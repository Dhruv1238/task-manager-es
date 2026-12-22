import { useEffect, useMemo, useState } from 'react'
import { FirebaseError } from 'firebase/app'
import Modal from '../ui/Modal'
import { useAuth } from '../../contexts/AuthContext'
import { useOrgStructure } from '../../contexts/AppConfigContext'
import { hasBackendCapability } from '../../lib/backendPermissions'
import { BackendHttpError, addUMSTenantMember, createUMSUser, invalidateBackendMemberDirectory, listBackendCompanyRoles, resolveBackendPrincipal, setBackendCompanyRoleHolder, type BackendCompanyRole } from '../../lib/backendApi'
import {
  createMember,
  generateTempPassword,
  type CreateMemberResult,
} from '../../lib/createMember'
import { usePermissions } from '../../hooks/usePermissions'

interface Props {
  open: boolean
  onClose: () => void
  onCreated?: (result: CreateMemberResult) => void
  onBackendCreated?: (result: CreateMemberResult) => void
}

function friendlyError(err: unknown): string {
  if (err instanceof FirebaseError) {
    switch (err.code) {
      case 'auth/email-already-in-use':
      case 'functions/already-exists':
        return 'A user with that email already exists.'
      case 'functions/permission-denied':
        return 'You do not have permission to create members or assign the selected role.'
      case 'functions/unauthenticated':
        return 'Your session expired. Sign in again and retry.'
      case 'auth/invalid-email':
        return 'That email address looks invalid.'
      case 'auth/weak-password':
        return 'The generated password was too weak. Try again.'
      case 'auth/network-request-failed':
        return 'Network error. Check your connection and try again.'
      default:
        return err.message
    }
  }
  return err instanceof Error ? err.message : 'Something went wrong.'
}

export default function NewMemberModal({ open, onClose, onCreated, onBackendCreated }: Props) {
  const { user, profile, backendAccess } = useAuth()
  const { isSuperAdmin } = usePermissions()
  const org = useOrgStructure()
  const [backendMode] = useState(() => Boolean(localStorage.getItem('es_access_token')))
  const [backendRoles, setBackendRoles] = useState<BackendCompanyRole[]>([])
  const [backendRolesLoading, setBackendRolesLoading] = useState(false)
  const [pendingUserId, setPendingUserId] = useState<string | null>(null)
  const [membershipAdded, setMembershipAdded] = useState(false)
  const [principalResolved, setPrincipalResolved] = useState(false)
  const roles = useMemo(() => backendMode
    ? backendRoles.filter((role) => !role.everyone).map((role, index) => ({ id: role.id, label: role.name, description: role.description ?? '', level: index, order: index, moduleGrants: {} }))
    : org.roleHierarchy ?? [], [backendMode, backendRoles, org.roleHierarchy])
  // The most basic role = lowest authority (highest level number, then order).
  const mostBasicId = useMemo(() => {
    const sorted = [...roles].sort((a, b) => b.level - a.level || b.order - a.order)
    return sorted[0]?.id
  }, [roles])
  const [email, setEmail] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [roleIds, setRoleIds] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<CreateMemberResult | null>(null)
  const [copied, setCopied] = useState(false)

  // Only super admins can adjust roles at creation; everyone else gets the
  // default basic role assigned silently.
  const canAssignBackendRole = hasBackendCapability(backendAccess, 'role_assign')
  const canPickRole = backendMode ? canAssignBackendRole : isSuperAdmin

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      if (open) {
        if (!pendingUserId) setRoleIds(!backendMode && mostBasicId ? [mostBasicId] : [])
      } else if (!pendingUserId || result) {
        setEmail('')
        setDisplayName('')
        setRoleIds([])
        setError(null)
        setSubmitting(false)
        setResult(null)
        setCopied(false)
        setBackendRoles([])
        setPendingUserId(null)
        setMembershipAdded(false)
        setPrincipalResolved(false)
      } else {
        setError(null)
      }
    })
    return () => { cancelled = true }
  }, [open, mostBasicId, backendMode, pendingUserId, result])

  useEffect(() => {
    if (!open || !backendMode || !canAssignBackendRole) return
    const token = localStorage.getItem('es_access_token')
    if (!token) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      setBackendRolesLoading(true)
      void listBackendCompanyRoles(token).then((roles) => {
        if (!cancelled) setBackendRoles(roles)
      }).catch((loadError) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Could not load WMS company roles.')
      }).finally(() => {
        if (!cancelled) setBackendRolesLoading(false)
      })
    })
    return () => { cancelled = true }
  }, [open, backendMode, canAssignBackendRole])

  async function handleSubmit() {
    if (!user) return
    setError(null)
    setSubmitting(true)
    try {
      const accessToken = localStorage.getItem('es_access_token')
      if (backendMode || accessToken) {
        if (!accessToken) throw new Error('Your backend session has expired. Sign in again before creating a member.')
        if (!canAssignBackendRole) throw new Error('Your effective WMS permissions do not allow member and role assignment.')
        if ((!roleIds.length && !backendRoles.some((role) => role.everyone)) || roleIds.some((id) => !backendRoles.some((role) => role.id === id && !role.everyone))) {
          throw new Error('Select a saved WMS company role, or configure an automatic everyone role, before creating this member.')
        }
        const normalizedEmail = email.trim().toLowerCase()
        let userId = pendingUserId
        let created = true
        if (!userId) {
          let createdUser: Awaited<ReturnType<typeof createUMSUser>>
          try {
            createdUser = await createUMSUser(accessToken, { identifier: normalizedEmail, name: displayName.trim() })
          } catch (createError) {
            if (createError instanceof BackendHttpError && createError.status === 409) {
              throw new Error('This UMS account already exists, but the response did not include its user ID. A user lookup-by-email API is required to safely continue.')
            }
            throw createError
          }
          userId = createdUser.id
          created = createdUser.created !== false
          setPendingUserId(userId)
        }
        if (!membershipAdded) {
          await addUMSTenantMember(accessToken, normalizedEmail)
          setMembershipAdded(true)
        }
        if (!principalResolved) {
          await resolveBackendPrincipal(accessToken, { externalSubject: userId, displayName: displayName.trim(), email: normalizedEmail })
          setPrincipalResolved(true)
        }
        for (const roleId of roleIds) await setBackendCompanyRoleHolder(accessToken, roleId, userId, true)
        const backendResult: CreateMemberResult = { uid: userId, email: normalizedEmail, tempPassword: null, reusedAccount: !created, displayName: displayName.trim(), roleIds }
        invalidateBackendMemberDirectory(accessToken)
        setResult(backendResult)
        onCreated?.(backendResult)
        onBackendCreated?.(backendResult)
        return
      }
      const tempPassword = generateTempPassword()
      const finalRoleIds = canPickRole ? roleIds : mostBasicId ? [mostBasicId] : []
      const res = await createMember(
        email.trim(),
        displayName.trim(),
        tempPassword,
        user.uid,
        profile?.displayName ?? user.email ?? 'Admin',
        finalRoleIds,
      )
      setResult(res)
      onCreated?.(res)
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleCopy() {
    if (!result) return
    await navigator.clipboard.writeText(`ID: ${result.email} \nPassword: ${result.tempPassword}`)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const inputCls =
    'w-full rounded-lg border border-line bg-fill-2 px-4 py-3 text-fg placeholder:text-fg-faint outline-none transition focus:border-brand-edge focus:bg-fill-3 focus:ring-2 focus:ring-brand-ring'

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={result ? 'Member created' : 'New member'}
      description={
        result
          ? backendMode
            ? 'The member can sign in using the workspace authentication flow.'
            : result.reusedAccount
            ? 'The existing sign-in account is now linked to this workspace.'
            : 'Share these credentials with the user out-of-band.'
          : backendMode ? 'Add a member to this workspace.' : 'Provision a new workspace account. A temporary password is generated automatically.'
      }
      closeOnBackdrop={!submitting && !pendingUserId}
    >
      {result ? (
        <div className="space-y-5">
          <div className="rounded-xl border border-line bg-card p-5">
            <div className="text-xs uppercase tracking-wider text-fg-subtle">Email</div>
            <div className="mt-1 font-mono text-sm text-fg">{result.email}</div>
              {result.tempPassword ? (
              <>
                <div className="mt-4 text-xs uppercase tracking-wider text-fg-subtle">
                  Temporary password
                </div>
                <div className="mt-1 font-mono text-sm text-fg">{result.tempPassword}</div>
              </>
            ) : (
              <p className="mt-4 text-sm text-fg-muted">
                {result.reusedAccount
                  ? 'This account already exists. The member can sign in with their existing method.'
                  : 'The member can sign in using the workspace authentication flow.'}
              </p>
            )}
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={handleCopy}
              disabled={!result.tempPassword}
              className="flex-1 rounded-lg border border-line bg-fill-2 px-4 py-3 text-sm font-medium text-fg-strong transition hover:bg-fill-4"
            >
              {result.tempPassword ? (copied ? 'Copied!' : 'Copy credentials') : result.reusedAccount ? 'Existing account linked' : 'Member added'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-lg bg-brand-gradient px-4 py-3 text-sm font-medium text-white shadow-lg shadow-purple-900/40 transition hover-brand-gradient"
            >
              Done
            </button>
          </div>

          {result.tempPassword && (
            <p className="text-center text-xs text-fg-subtle">
              You can always look up this password from the Members page.
            </p>
          )}
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            e.stopPropagation()
            void handleSubmit()
          }}
          className="space-y-5"
          noValidate
        >
          <div className="space-y-1.5">
            <label htmlFor="member-name" className="text-sm font-medium text-fg-muted">
              Display name
            </label>
            <input
              id="member-name"
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Alex Morgan"
              autoComplete="off"
              className={inputCls}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="member-email" className="text-sm font-medium text-fg-muted">
              Email
            </label>
            <input
              id="member-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="alex@company.com"
              autoComplete="off"
              className={inputCls}
            />
          </div>

          {backendRolesLoading && backendMode && <p role="status" className="text-xs text-fg-subtle">Loading WMS company rolesâ€¦</p>}
          {canPickRole && (
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-fg-muted">Roles</label>
              <div className="space-y-0.5 rounded-lg border border-line bg-fill-2 p-2">
                {[...roles]
                  .sort((a, b) => a.level - b.level || a.order - b.order)
                  .map((r) => {
                    const on = roleIds.includes(r.id)
                    return (
                      <label
                        key={r.id}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm text-fg-muted transition hover:bg-fill-3"
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() =>
                            setRoleIds(on ? roleIds.filter((x) => x !== r.id) : [...roleIds, r.id])
                          }
                        />
                        <span className="min-w-0 flex-1 truncate">{r.label}</span>
                      </label>
                    )
                  })}
              </div>
              <p className="text-xs text-fg-subtle">
                {backendMode ? 'Select the saved company role to assign. Higher roles grant more access.' : 'New members get the most basic role by default. Higher roles grant more access.'}
              </p>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-tone-danger-bd bg-tone-danger-bg px-4 py-3 text-sm text-tone-danger-fg"
            >
              {error}
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="flex-1 rounded-lg border border-line bg-fill-2 px-4 py-3 text-sm font-medium text-fg-muted transition hover:bg-fill-4 disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || backendRolesLoading || !email || !displayName || (backendMode && (!canAssignBackendRole || (!roleIds.length && !backendRoles.some((role) => role.everyone))))}
              className="flex-1 rounded-lg bg-brand-gradient px-4 py-3 text-sm font-medium text-white shadow-lg shadow-purple-900/40 transition hover-brand-gradient disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? (
                <span className="inline-flex items-center justify-center gap-2">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-line-strong border-t-white" />
                  Creating…
                </span>
              ) : (
                'Create member'
              )}
            </button>
          </div>
        </form>
      )}
    </Modal>
  )
}
