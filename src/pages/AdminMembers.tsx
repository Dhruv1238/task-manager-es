import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  type Timestamp,
  type QueryDocumentSnapshot,
  type DocumentData,
} from 'firebase/firestore'
import { getFunctions, httpsCallable } from 'firebase/functions'
import { useAuth } from '../contexts/AuthContext'
import { useOrgStructure } from '../contexts/AppConfigContext'
import { usePermissions } from '../hooks/usePermissions'
import { setUserRoles, setUserStatus, tenantCol } from '../lib/firestore'
import { hasBackendCapability } from '../lib/backendPermissions'
import { formatBackendRoleError, getUMSUser, listBackendCompanyRoleHolders, listBackendCompanyRoles, listBackendMembers, patchBackendPrincipal, replaceBackendMemberRoles, resolveBackendPrincipal, searchBackendProfiles, updateBackendProfile, updateUMSUserName } from '../lib/backendApi'
import type { BackendCompanyRole, BackendProfile } from '../lib/backendApi'
import type { CreateMemberResult } from '../lib/createMember'
import { usePaginatedQuery } from '../hooks/usePaginatedQuery'
import { useAllTeams } from '../hooks/useAllTeams'
import type { User } from '../types/models'
import type { RoleDef } from '../types/v2'
import AdminActionBar from '../components/admin/AdminActionBar'
import SearchInput from '../components/ui/SearchInput'
import Modal from '../components/ui/Modal'
import { app } from '../lib/firebase'

const PAGE_SIZE = 25

function initials(u: User): string {
  const src = u.displayName || u.email || '?'
  const parts = src.split(/[\s@._-]+/).filter(Boolean)
  const letters = parts.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '')
  return letters.join('') || '?'
}

function formatDate(ts: Timestamp | undefined): string {
  if (!ts) return '—'
  const d = ts.toDate()
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

// Read-only chips of the configured roles a user holds.
function RoleChips({ user, roles }: { user: User; roles: RoleDef[] }) {
  const held = roles.filter((r) => (user.roleIds ?? []).includes(r.id))
  if (held.length === 0) return <span className="text-fg-faint">— none —</span>
  return (
    <span className="flex flex-wrap gap-1">
      {held.map((r) => (
        <span
          key={r.id}
          className="inline-flex items-center rounded-full border border-brand-edge bg-brand-soft px-2 py-0.5 text-xs font-medium text-brand"
        >
          {r.label}
        </span>
      ))}
    </span>
  )
}

function ProfileEditModal({
  user,
  saving,
  error,
  onClose,
  onSave,
  emailEditable,
}: {
  user: User | null
  saving: boolean
  error: string | null
  onClose: () => void
  onSave: (uid: string, displayName: string, email: string) => void
  emailEditable: boolean
}) {
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  useEffect(() => {
    setDisplayName(user?.displayName ?? '')
    setEmail(user?.email ?? '')
  }, [user])
  if (!user) return null
  return (
    <Modal open onClose={onClose} title={`Edit member · ${user.displayName}`} description="Update the member's profile." closeOnBackdrop={!saving}>
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); onSave(user.uid, displayName, email) }}>
        {error && <p className="rounded-lg border border-tone-danger-bd bg-tone-danger-bg px-3 py-2 text-sm text-tone-danger-fg">{error}</p>}
        <label className="block space-y-1.5 text-sm text-fg-muted">
          <span>Name</span>
          <input autoFocus required maxLength={100} value={displayName} onChange={(event) => setDisplayName(event.target.value)} className="w-full rounded-lg border border-line bg-fill-1 px-3 py-2.5 text-fg outline-none focus:border-brand" />
        </label>
        <label className="block space-y-1.5 text-sm text-fg-muted">
          <span>Email</span>
          <input required type="email" maxLength={254} value={email} disabled={!emailEditable} onChange={(event) => setEmail(event.target.value)} className="w-full rounded-lg border border-line bg-fill-1 px-3 py-2.5 text-fg outline-none focus:border-brand disabled:cursor-not-allowed disabled:opacity-60" />
          <span className="block text-xs text-fg-subtle">{emailEditable ? "This updates the member's UPS profile. Sign-in credentials are managed separately." : 'Email changes are not supported for UMS-only members.'}</span>
        </label>
        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} disabled={saving} className="flex-1 rounded-lg border border-line bg-fill-2 px-4 py-2.5 text-sm font-medium text-fg-muted disabled:opacity-60">Cancel</button>
          <button type="submit" disabled={saving || !displayName.trim() || (emailEditable && !email.trim())} className="flex-1 rounded-lg bg-brand-gradient px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60">{saving ? 'Saving…' : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  )
}

// Modal checklist for assigning the configured roles a user holds. The platform
// tier (super-admin / admin) is derived from these — there's no separate role
// ladder anymore.
function RoleAssignModal({
  open,
  user,
  roles,
  saving,
  error,
  onClose,
  onSave,
}: {
  open: boolean
  user: User | null
  roles: RoleDef[]
  saving: boolean
  error: string | null
  onClose: () => void
  onSave: (uid: string, roleIds: string[]) => void
}) {
  const [sel, setSel] = useState<string[]>([])
  useEffect(() => {
    if (user) setSel(user.roleIds ?? [])
  }, [user])
  if (!user) return null
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Roles · ${user.displayName}`}
      description="Assign the roles this person holds. Their access tier is derived from these roles."
      closeOnBackdrop={!saving}
    >
      {error && <p className="mb-3 rounded-lg border border-tone-danger-bd bg-tone-danger-bg px-3 py-2 text-sm text-tone-danger-fg">{error}</p>}
      <div className="space-y-1">
        {roles.length === 0 ? (
          <p className="text-sm text-fg-subtle">
            No roles defined yet — set them up under Roles &amp; access first.
          </p>
        ) : (
          [...roles]
            .sort((a, b) => a.level - b.level || a.order - b.order)
            .map((r) => {
              const on = sel.includes(r.id)
              return (
                <label
                  key={r.id}
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-sm text-fg-muted transition hover:bg-fill-2"
                >
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => setSel(on ? sel.filter((x) => x !== r.id) : [...sel, r.id])}
                  />
                  <span className="min-w-0 flex-1 truncate text-fg">{r.label}</span>
                  <span className="text-xs text-fg-subtle">Level {r.level}</span>
                </label>
              )
            })
        )}
      </div>
      <div className="flex gap-3 pt-4">
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          className="flex-1 rounded-lg border border-line bg-fill-2 px-4 py-2.5 text-sm font-medium text-fg-muted transition hover:bg-fill-4 disabled:opacity-60"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onSave(user.uid, sel)}
          disabled={saving}
          className="flex-1 rounded-lg bg-brand-gradient px-4 py-2.5 text-sm font-medium text-white shadow-md shadow-purple-900/30 transition hover-brand-gradient disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save roles'}
        </button>
      </div>
    </Modal>
  )
}

export default function AdminMembers() {
  const { user: firebaseUser, profile, backendAccess } = useAuth()
  const firebaseUserId = firebaseUser?.uid
  const firebaseUserEmail = firebaseUser?.email
  // Keep this page in REST mode for its lifetime even if an expired session
  // clears the token; a failed REST request must never switch to Firestore.
  const [backendMode] = useState(() => Boolean(localStorage.getItem('es_access_token')))
  const perms = usePermissions()
  const org = useOrgStructure()
  const { teams: backendTeams } = useAllTeams({ backendOnly: backendMode })
  const [backendMembers, setBackendMembers] = useState<BackendProfile[]>([])
  const [backendLoading, setBackendLoading] = useState(false)
  const [backendError, setBackendError] = useState<string | null>(null)
  const [backendPage, setBackendPage] = useState(0)
  const [backendLast, setBackendLast] = useState(false)
  const [backendTotal, setBackendTotal] = useState(0)
  const [backendLoadingMore, setBackendLoadingMore] = useState(false)
  const [backendRoles, setBackendRoles] = useState<BackendCompanyRole[]>([])
  const [backendRoleIdsByUser, setBackendRoleIdsByUser] = useState<Record<string, string[]>>({})
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [revealed, setRevealed] = useState<Set<string>>(new Set())
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [editing, setEditing] = useState<User | null>(null)
  const [profileTarget, setProfileTarget] = useState<User | null>(null)
  const [profileSaving, setProfileSaving] = useState(false)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [savingRoles, setSavingRoles] = useState(false)
  const [roleError, setRoleError] = useState<string | null>(null)
  const canAssignRoles = backendMode && hasBackendCapability(backendAccess, 'role_assign')
  const canEditRoles = backendMode ? canAssignRoles : perms.isSuperAdmin
  // Deactivation is gated on the members:update permission (super-admins always
  // qualify via the coarse flag). The confirm modal + per-row guardrails below
  // enforce no-self-deactivate and the last-super-admin rule.
  const canEditProfiles = backendMode ? canAssignRoles : perms.isSuperAdmin
  const canManageMembers = backendMode ? canAssignRoles : (perms.isSuperAdmin || perms.can('members', 'update'))
  // Temp-password visibility is its own sensitive grant (credentials module in
  // the access matrix) — members:view alone must not expose credentials.
  const canViewCredentials = !backendMode && (perms.isSuperAdmin || perms.can('credentials', 'view'))
  const [statusTarget, setStatusTarget] = useState<User | null>(null)
  const [statusSaving, setStatusSaving] = useState(false)
  const [statusError, setStatusError] = useState<string | null>(null)

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim().toLowerCase()), 600)
    return () => clearTimeout(t)
  }, [search])

  useEffect(() => {
    if (!backendMode) return
    let cancelled = false
    const token = localStorage.getItem('es_access_token')
    queueMicrotask(() => {
      if (cancelled) return
      setBackendMembers([])
      setBackendPage(0)
      setBackendLast(false)
      setBackendTotal(0)
      if (!token) {
        setBackendError('Your backend session has expired. Sign in again to load members.')
        return
      }
      setBackendLoading(true)
      setBackendError(null)
      const authenticatedUser = firebaseUserId ? { userId: firebaseUserId, displayName: profile?.displayName, email: profile?.email ?? firebaseUserEmail ?? '' } : undefined
      void listBackendMembers(token, { page: 0, size: 20, searchQuery: debouncedSearch, authenticatedUser }).then((page) => {
        if (cancelled) return
        setBackendMembers(page.members)
        setBackendPage(page.page)
        setBackendLast(page.last)
        setBackendTotal(page.totalElements)
      }).catch((loadError) => {
        if (!cancelled) setBackendError(loadError instanceof Error ? loadError.message : 'Could not load WMS members.')
      }).finally(() => { if (!cancelled) setBackendLoading(false) })
    })
    return () => { cancelled = true }
  }, [backendMode, debouncedSearch, firebaseUserId, firebaseUserEmail, profile?.displayName, profile?.email])

  useEffect(() => {
    const token = localStorage.getItem('es_access_token')
    if (!backendMode || !token || !canAssignRoles) return
    let cancelled = false
    void listBackendCompanyRoles(token).then(async (roles) => {
      const holderRows = await Promise.all(roles.map(async (role) => [
        role,
        await listBackendCompanyRoleHolders(token, role.id),
      ] as const))
      if (cancelled) return
      setBackendRoles(roles)
      const byUser: Record<string, string[]> = {}
      for (const [role, holders] of holderRows) {
        for (const holder of holders) {
          const userId = holder.userId
          if (!userId) continue
          byUser[userId] = [...(byUser[userId] ?? []), String(role.key ?? role.id)]
        }
      }
      setBackendRoleIdsByUser(byUser)
    }).catch((error) => {
      if (!cancelled) setRoleError(error instanceof Error ? error.message : 'Could not load WMS role assignments.')
    })
    return () => { cancelled = true }
  }, [backendMode, canAssignRoles])

  const buildQuery = useCallback(
    (cursor: QueryDocumentSnapshot<DocumentData> | null) => {
      const usersRef = tenantCol('users')
      const constraints = []
      if (debouncedSearch) {
        constraints.push(where('displayNameLower', '>=', debouncedSearch))
        constraints.push(where('displayNameLower', '<=', debouncedSearch + ''))
        constraints.push(orderBy('displayNameLower'))
      } else {
        constraints.push(orderBy('createdAt', 'desc'))
      }
      if (cursor) constraints.push(startAfter(cursor))
      constraints.push(limit(PAGE_SIZE))
      return backendMode ? null : query(usersRef, ...constraints)
    },
    [backendMode, debouncedSearch],
  )

  const { items: firestoreUsers, setItems: setUsers, loading: firestoreLoading, loadingMore: firestoreLoadingMore, hasMore: firestoreHasMore, loadMore, error: firestoreError } =
    usePaginatedQuery<User>(buildQuery, PAGE_SIZE, [backendMode, debouncedSearch], (snap) => snap.data() as User)

  const hierarchyRoles = useMemo(() => backendMode
    ? backendRoles.map((role, index) => ({ id: String(role.key ?? role.id), label: role.name, description: role.description ?? '', level: index + 1, order: index, moduleGrants: {} })) as RoleDef[]
    : org.roleHierarchy ?? [], [backendMode, backendRoles, org.roleHierarchy])
  const teamIdsByUser = new Map<string, string[]>()
  if (backendMode) {
    for (const team of backendTeams) for (const uid of team.memberIds) {
      teamIdsByUser.set(uid, [...(teamIdsByUser.get(uid) ?? []), team.id])
    }
  }
  const filteredBackendMembers = backendMembers.map((member) => ({
    ...member,
    teamIds: teamIdsByUser.get(member.userId) ?? member.teamIds,
    roleIds: backendRoleIdsByUser[member.userId] ?? [],
  }))
  const users = backendMode
    ? filteredBackendMembers as User[]
    : firestoreUsers
  const loading = backendMode ? backendLoading : firestoreLoading
  const error = backendMode ? (backendError ? new Error(backendError) : null) : firestoreError
  const hasMore = backendMode ? !backendLast : firestoreHasMore
  const loadingMore = backendMode ? backendLoadingMore : firestoreLoadingMore

  async function loadMoreMembers() {
    const token = localStorage.getItem('es_access_token')
    if (!token || backendLast || backendLoadingMore) return
    setBackendLoadingMore(true)
    setBackendError(null)
    try {
      const authenticatedUser = firebaseUser ? { userId: firebaseUser.uid, displayName: profile?.displayName, email: profile?.email ?? firebaseUser.email ?? '' } : undefined
      const page = await listBackendMembers(token, { page: backendPage + 1, size: 20, searchQuery: debouncedSearch, authenticatedUser })
      setBackendMembers((current) => {
        const merged = new Map(current.map((member) => [member.userId, member]))
        for (const member of page.members) {
          const existing = merged.get(member.userId)
          merged.set(member.userId, existing?.profileId ? { ...member, backendPrincipalId: member.backendPrincipalId ?? existing.backendPrincipalId } : member)
        }
        return [...merged.values()]
      })
      setBackendPage(page.page)
      setBackendLast(page.last)
      setBackendTotal(page.totalElements)
    } catch (loadError) {
      setBackendError(loadError instanceof Error ? loadError.message : 'Could not load more WMS members.')
    } finally { setBackendLoadingMore(false) }
  }

  async function refreshBackendMembers(createdMember?: CreateMemberResult) {
    const token = localStorage.getItem('es_access_token')
    if (!token) return
    const authenticatedUser = firebaseUser ? { userId: firebaseUser.uid, displayName: profile?.displayName, email: profile?.email ?? firebaseUser.email ?? '' } : undefined
    try {
      const page = await listBackendMembers(token, { page: 0, size: 20, searchQuery: debouncedSearch, authenticatedUser })
      let members = page.members
      if (createdMember) {
        const createdRow = (await searchBackendProfiles(token, '', [createdMember.uid], authenticatedUser)).find((member) => member.userId === createdMember.uid)
        if (createdRow && !members.some((member) => member.userId === createdRow.userId)) members = [...members, createdRow]
        if (createdRow && createdMember.roleIds?.length) {
          const roleIds = createdMember.roleIds.map((id) => String(backendRoles.find((role) => role.id === id)?.key ?? id))
          setBackendRoleIdsByUser((current) => ({ ...current, [createdRow.userId]: roleIds }))
        }
      }
      setBackendMembers(members)
      setBackendPage(page.page)
      setBackendLast(page.last)
      setBackendTotal(page.totalElements + (createdMember && !page.members.some((member) => member.userId === createdMember.uid) ? 1 : 0))
    } catch (error) {
      setBackendError(error instanceof Error ? error.message : 'Member was created, but the list could not refresh.')
    }
  }

  function toggleReveal(uid: string) {
    setRevealed((prev) => {
      const next = new Set(prev)
      if (next.has(uid)) next.delete(uid)
      else next.add(uid)
      return next
    })
  }

  async function copyCredentials(u: User) {
    if (!u.tempPassword) return
    await navigator.clipboard.writeText(`ID: ${u.email} \nPassword: ${u.tempPassword}`)
    setCopiedId(u.uid)
    setTimeout(() => setCopiedId((id) => (id === u.uid ? null : id)), 2000)
  }

  async function saveRoles(uid: string, nextRoleIds: string[]) {
    const target = users.find((u) => u.uid === uid)
    if (!target) return
    const token = localStorage.getItem('es_access_token')
    if (backendMode) {
      if (!token) { setRoleError('Your backend session has expired. Sign in again before changing roles.'); return }
      if (!canAssignRoles) return
      setRoleError(null)
      setSavingRoles(true)
      try {
        const heldRoles = await replaceBackendMemberRoles(token, uid, nextRoleIds, backendRoles)
        setBackendRoleIdsByUser((previous) => ({
          ...previous,
          [uid]: heldRoles.filter((role) => !role.everyone).map((role) => String(role.key ?? role.id)),
        }))
        setEditing(null)
      } catch (saveError) {
        try {
          const refreshed = await listBackendCompanyRoles(token, uid)
          setBackendRoleIdsByUser((previous) => ({
            ...previous,
            [uid]: refreshed.filter((role) => !role.everyone).map((role) => String(role.key ?? role.id)),
          }))
        } catch { /* Keep the last known values while the partial change is reported. */ }
        setRoleError(formatBackendRoleError(saveError))
      } finally {
        setSavingRoles(false)
      }
      return
    }
    if (!firebaseUser) return
    const fromRoleIds = target.roleIds ?? []
    setSavingRoles(true)
    try {
      await setUserRoles({
        uid,
        roleIds: nextRoleIds,
        fromRoleIds,
        actorId: firebaseUser.uid,
        actorName: profile?.displayName ?? firebaseUser.email ?? 'Admin',
        targetName: target.displayName,
      })
      setUsers((prev) => prev.map((m) => (m.uid === uid ? { ...m, roleIds: nextRoleIds } : m)))
      setEditing(null)
    } finally {
      setSavingRoles(false)
    }
  }

  async function saveProfile(uid: string, displayName: string, email: string) {
    setProfileError(null)
    setProfileSaving(true)
    try {
      if (backendMode) {
        const token = localStorage.getItem('es_access_token')
        const target = backendMembers.find((member) => member.userId === uid)
        if (!token) throw new Error('Your backend session has expired. Sign in again before editing this profile.')
        if (!canEditProfiles) throw new Error('Your current WMS access does not allow profile editing.')
        if (!target) throw new Error('Member is no longer loaded. Refresh the Members page and retry.')
        if (target.profileId) {
          const updated = await updateBackendProfile(token, target, { displayName, email })
          const refreshed = (await searchBackendProfiles(token, '', [uid], { userId: firebaseUser?.uid ?? '', displayName: profile?.displayName, email: profile?.email ?? firebaseUser?.email ?? '' })).find((member) => member.userId === uid)
          const nextProfile = refreshed ?? updated
          if (nextProfile) setBackendMembers((current) => current.map((member) => member.userId === uid ? nextProfile : member))
        } else {
          await updateUMSUserName(token, uid, displayName.trim())
          const identity = await getUMSUser(token, uid)
          setBackendMembers((current) => current.map((member) => member.userId === uid
            ? { ...member, displayName: identity.name?.trim() || displayName.trim(), email: member.email || identity.email || '' }
            : member))
        }
        setProfileTarget(null)
        return
      }
      const updateProfile = httpsCallable<
        { uid: string; displayName: string; email: string },
        { uid: string; displayName: string; email: string }
      >(getFunctions(app), 'updateMemberProfile')
      const result = await updateProfile({ uid, displayName: displayName.trim(), email: email.trim() })
      setUsers((prev) => prev.map((member) => member.uid === uid ? { ...member, ...result.data } : member))
      setProfileTarget(null)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not update this member.'
      const code = typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code ?? '')
        : ''
      setProfileError(code ? `${code}: ${message}` : message.replace(/^FirebaseError:\s*/i, ''))
    } finally {
      setProfileSaving(false)
    }
  }

  async function confirmStatusChange() {
    const target = statusTarget
    if (!target) return
    if (backendMode) {
      const token = localStorage.getItem('es_access_token')
      if (!token || !canManageMembers) {
        setStatusError('WMS principal status cannot be changed with the current permission or member data.')
        return
      }
      const backendStatus = target.backendStatus === 'SUSPENDED' || target.backendStatus === 'DELETED' ? 'ACTIVE' : 'SUSPENDED'
      setStatusError(null)
      setStatusSaving(true)
      try {
        const profile = backendMembers.find((member) => member.userId === target.uid)
        if (!profile) throw new Error('Member profile is no longer loaded. Refresh the Members page and retry.')
        const principalId = profile.backendPrincipalId ?? (await resolveBackendPrincipal(token, {
          externalSubject: profile.userId,
          displayName: profile.displayName,
          email: profile.email,
        })).id
        await patchBackendPrincipal(token, principalId, { status: backendStatus })
        setBackendMembers((current) => current.map((member) => member.userId === target.uid
          ? { ...member, backendPrincipalId: principalId, backendStatus }
          : member))
        setStatusTarget(null)
      } catch (error) {
        setStatusError(error instanceof Error ? error.message : 'Could not update the WMS principal status.')
      } finally { setStatusSaving(false) }
      return
    }
    if (!firebaseUser) return
    const nextStatus: 'active' | 'deactivated' =
      target.status === 'deactivated' ? 'active' : 'deactivated'
    setStatusError(null)
    setStatusSaving(true)
    try {
      // Guardrail: never deactivate the last active super-admin. One-shot count
      // (the paginated list isn't a reliable global tally).
      if (nextStatus === 'deactivated' && target.globalRole === 'super_admin') {
        const snap = await getDocs(
          query(tenantCol('users'), where('globalRole', '==', 'super_admin')),
        )
        const activeSuperAdmins = snap.docs
          .map((d) => d.data() as User)
          .filter((m) => m.status !== 'deactivated')
        if (activeSuperAdmins.length <= 1) {
          setStatusError("Can't deactivate the last active super-admin.")
          return
        }
      }
      await setUserStatus({
        uid: target.uid,
        status: nextStatus,
        actorId: firebaseUser.uid,
        actorName: profile?.displayName ?? firebaseUser.email ?? 'Admin',
        targetName: target.displayName,
      })
      setUsers((prev) =>
        prev.map((m) => (m.uid === target.uid ? { ...m, status: nextStatus } : m)),
      )
      setStatusTarget(null)
    } finally {
      setStatusSaving(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-fg">Members</h1>
          <p className="mt-1 flex items-center gap-2 text-sm text-fg-subtle">
            {loading && users.length === 0 ? (
              'Loading…'
            ) : (
              <>
                <span>
                  Showing {backendMode ? backendTotal : users.length} user{(backendMode ? backendTotal : users.length) === 1 ? '' : 's'}
                  {hasMore ? '+' : ''}
                </span>
                {loading && (
                  <span
                    className="inline-block h-3 w-3 animate-spin rounded-full border-[1.5px] border-line-strong border-t-fg-strong"
                    aria-label="Refreshing"
                  />
                )}
              </>
            )}
          </p>
        </div>
        <AdminActionBar memberCreationBlocked={backendMode} onMemberCreated={(result) => { void refreshBackendMembers(result) }} />
      </div>

      {backendMode && roleError && (
        <p className="mb-4 rounded-lg border border-tone-danger-bd bg-tone-danger-bg px-4 py-3 text-sm text-tone-danger-fg">Could not load WMS role assignments. {roleError}</p>
      )}
      {backendMode && backendError && backendMembers.length > 0 && (
        <p role="alert" className="mb-4 rounded-lg border border-tone-danger-bd bg-tone-danger-bg px-4 py-3 text-sm text-tone-danger-fg">Could not load all members. {backendError}</p>
      )}

      <div className="mb-4 flex items-center gap-3">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search members"
          infoText={backendMode ? 'Searches registered member profiles by name or email.' : 'Matches member names that start with what you type. Search is case-insensitive.'}
          className="flex-1 max-w-sm"
        />
      </div>

      <div className="overflow-hidden rounded-2xl border border-line bg-card">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-line text-sm">
            <thead className="bg-fill-1">
              <tr className="text-left text-xs uppercase tracking-wider text-fg-subtle">
                <th className="px-6 py-3 font-medium">Member</th>
                <th className="px-6 py-3 font-medium">Role</th>
                <th className="px-6 py-3 font-medium">Teams</th>
                <th className="px-6 py-3 font-medium">Temp password</th>
                <th className="px-6 py-3 font-medium">Created</th>
                <th className="px-6 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {loading && users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-fg-subtle">
                    Loading members…
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-tone-danger-fg/80">
                    Couldn't load members. {error.message}
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-fg-subtle">
                    {debouncedSearch
                      ? 'No members match your search.'
                      : backendMode
                        ? 'No members found.'
                        : 'No members yet. Click "+ New Member" to provision one.'}
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const isSelf = firebaseUser?.uid === u.uid
                  const isRevealed = revealed.has(u.uid)
                  const isCopied = copiedId === u.uid
                  const isDeactivated = backendMode ? u.backendStatus === 'SUSPENDED' || u.backendStatus === 'DELETED' : u.status === 'deactivated'
                  // Only a super-admin may deactivate another super-admin; nobody
                  // may deactivate themselves.
                  const canManageThis =
                    canManageMembers &&
                    !isSelf &&
                    (u.globalRole !== 'super_admin' || perms.isSuperAdmin)
                  return (
                    <tr key={u.uid} className="transition hover:bg-fill-1">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-gradient-br text-xs font-semibold text-white">
                            {initials(u)}
                          </div>
                          <div>
                            <div className="font-medium text-fg">
                              {u.displayName}
                              {isSelf && (
                                <span className="ml-2 text-xs font-normal text-fg-subtle">(you)</span>
                              )}
                              {isDeactivated && (
                                <span className="ml-2 inline-flex items-center rounded-full border border-tone-danger-bd bg-tone-danger-bg px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-tone-danger-fg">
                                  Deactivated
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-fg-subtle">{u.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2">
                          {backendMode && !canAssignRoles
                            ? <span className="text-fg-faint" title="WMS role assignments require the role_assign capability">Unavailable</span>
                            : <RoleChips user={u} roles={hierarchyRoles} />}
                          {canEditRoles && !isSelf && (
                            <button
                              type="button"
                              onClick={() => setEditing(u)}
                              className="shrink-0 text-xs text-brand transition hover:underline"
                            >
                              Edit
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-fg-muted">{u.teamIds?.length ?? 0}</td>
                      <td className="px-6 py-4">
                        {backendMode ? (
                          <span className="text-fg-faint" title="Temporary credentials are not provided by the connected APIs">Unavailable</span>
                        ) : !canViewCredentials ? (
                          <span
                            className="text-fg-faint"
                            title="Requires the Credentials permission"
                          >
                            ••••••••
                          </span>
                        ) : u.tempPassword ? (
                          <div className="flex items-center gap-2">
                            <code className="rounded bg-fill-2 px-2 py-1 font-mono text-xs text-fg-muted">
                              {isRevealed ? u.tempPassword : '••••••••••••'}
                            </code>
                            <button
                              type="button"
                              onClick={() => toggleReveal(u.uid)}
                              className="rounded p-1 text-fg-subtle transition hover:bg-fill-2 hover:text-fg-muted"
                              aria-label={isRevealed ? 'Hide password' : 'Reveal password'}
                            >
                              {isRevealed ? (
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                                  <line x1="1" y1="1" x2="23" y2="23" />
                                </svg>
                              ) : (
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                                  <circle cx="12" cy="12" r="3" />
                                </svg>
                              )}
                            </button>
                          </div>
                        ) : (
                          <span className="text-fg-faint">—</span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-fg-muted">{formatDate(u.createdAt)}</td>
                      <td className="px-6 py-4">
                        <div className="flex items-center justify-end gap-2">
                          {u.tempPassword && canViewCredentials && (
                            <button
                              type="button"
                              onClick={() => copyCredentials(u)}
                              title="Copy user credentials"
                              className="inline-flex min-w-20 items-center justify-center whitespace-nowrap rounded-md border border-line bg-fill-2 px-2.5 py-1.5 text-xs font-medium text-fg-muted transition hover:bg-fill-4"
                            >
                              {isCopied ? 'Copied' : 'Copy'}
                            </button>
                          )}
                          {canManageThis ? (
                            <button
                              type="button"
                              onClick={() => {
                                setStatusError(null)
                                setStatusTarget(u)
                              }}
                              className={
                                isDeactivated
                                  ? 'inline-flex min-w-24 items-center justify-center whitespace-nowrap rounded-md border border-line bg-fill-2 px-2.5 py-1.5 text-xs font-medium text-fg-muted transition hover:bg-fill-4'
                                  : 'inline-flex min-w-24 items-center justify-center whitespace-nowrap rounded-md border border-tone-danger-bd px-2.5 py-1.5 text-xs font-medium text-tone-danger-fg transition hover:bg-tone-danger-bg'
                              }
                            >
                              {isDeactivated ? 'Reactivate' : 'Deactivate'}
                            </button>
                          ) : backendMode ? (
                            <button type="button" disabled title="WMS principal status changes require the role_assign capability." className="inline-flex min-w-24 cursor-not-allowed items-center justify-center whitespace-nowrap rounded-md border border-line px-2.5 py-1.5 text-xs font-medium text-fg-faint opacity-50">Deactivate</button>
                          ) : null}
                          {canEditProfiles && !isSelf ? (
                            <button type="button" onClick={() => { setProfileError(null); setProfileTarget(u) }} className="inline-flex min-w-20 items-center justify-center whitespace-nowrap rounded-md border border-line bg-fill-2 px-2.5 py-1.5 text-xs font-medium text-fg-muted transition hover:bg-fill-4">
                              Edit profile
                            </button>
                          ) : backendMode && !isSelf ? (
                            <button type="button" disabled title="Profile editing is not available with your current permission." className="inline-flex min-w-20 cursor-not-allowed items-center justify-center whitespace-nowrap rounded-md border border-line px-2.5 py-1.5 text-xs font-medium text-fg-faint opacity-50">Edit profile</button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {hasMore && (
        <div className="mt-6 flex justify-center">
          <button
            type="button"
            onClick={backendMode ? loadMoreMembers : loadMore}
            disabled={loadingMore}
            className="inline-flex items-center gap-2 rounded-lg border border-line bg-fill-2 px-4 py-2 text-sm font-medium text-fg-muted transition hover:bg-fill-4 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loadingMore ? (
              <>
                <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-[1.5px] border-line-strong border-t-fg-strong" />
                Loading…
              </>
            ) : (
              'Load more'
            )}
          </button>
        </div>
      )}

      <RoleAssignModal
        open={Boolean(editing)}
        user={editing}
        roles={backendMode ? hierarchyRoles.filter((role) => !backendRoles.some((candidate) => candidate.everyone && (candidate.key === role.id || candidate.id === role.id))) : hierarchyRoles}
        saving={savingRoles}
        error={roleError}
        onClose={() => setEditing(null)}
        onSave={saveRoles}
      />

      <ProfileEditModal
        user={profileTarget}
        saving={profileSaving}
        error={profileError}
        emailEditable={!backendMode || Boolean(profileTarget?.profileId)}
        onClose={() => { if (!profileSaving) setProfileTarget(null) }}
        onSave={saveProfile}
      />

      <Modal
        open={Boolean(statusTarget)}
        onClose={() => {
          if (!statusSaving) setStatusTarget(null)
        }}
        title={
          (backendMode ? statusTarget?.backendStatus === 'SUSPENDED' || statusTarget?.backendStatus === 'DELETED' : statusTarget?.status === 'deactivated')
            ? `Reactivate ${statusTarget?.displayName}?`
            : `Deactivate ${statusTarget?.displayName ?? ''}?`
        }
        description={
          (backendMode ? statusTarget?.backendStatus === 'SUSPENDED' || statusTarget?.backendStatus === 'DELETED' : statusTarget?.status === 'deactivated')
            ? backendMode
              ? 'This updates the WMS principal status to ACTIVE. UMS account status is managed separately.'
              : 'They will be able to sign in and use the portal again.'
            : backendMode
              ? 'This suspends the WMS principal. It does not change UMS login credentials.'
              : 'They will be signed out immediately and blocked from signing in until an admin reactivates them.'
        }
        closeOnBackdrop={!statusSaving}
      >
        {statusError && (
          <p className="mb-3 rounded-lg border border-tone-danger-bd bg-tone-danger-bg px-3 py-2 text-sm text-tone-danger-fg">
            {statusError}
          </p>
        )}
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={() => setStatusTarget(null)}
            disabled={statusSaving}
            className="flex-1 rounded-lg border border-line bg-fill-2 px-4 py-2.5 text-sm font-medium text-fg-muted transition hover:bg-fill-4 disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={confirmStatusChange}
            disabled={statusSaving}
            className={
              (backendMode ? statusTarget?.backendStatus === 'SUSPENDED' || statusTarget?.backendStatus === 'DELETED' : statusTarget?.status === 'deactivated')
                ? 'flex-1 rounded-lg bg-brand-gradient px-4 py-2.5 text-sm font-medium text-white shadow-md shadow-purple-900/30 transition hover-brand-gradient disabled:opacity-60'
                : 'flex-1 rounded-lg border border-tone-danger-bd bg-tone-danger-bg px-4 py-2.5 text-sm font-medium text-tone-danger-fg transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60'
            }
          >
            {statusSaving
              ? 'Saving…'
            : (backendMode ? statusTarget?.backendStatus === 'SUSPENDED' || statusTarget?.backendStatus === 'DELETED' : statusTarget?.status === 'deactivated')
                ? 'Reactivate'
                : 'Deactivate'}
          </button>
        </div>
      </Modal>
    </div>
  )
}
