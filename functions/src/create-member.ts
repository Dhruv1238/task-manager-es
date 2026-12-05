import { getAuth } from 'firebase-admin/auth'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { HttpsError, onCall } from 'firebase-functions/v2/https'

type RoleDef = {
  id: string
  level: number
  order?: number
  moduleGrants?: Record<string, { create?: boolean }>
  legacyGlobalRole?: string
}

function canCreateMembers(profile: FirebaseFirestore.DocumentData, roles: RoleDef[]): boolean {
  if (profile.globalRole === 'admin' || profile.globalRole === 'super_admin') return true
  const heldIds = Array.isArray(profile.roleIds) ? profile.roleIds : []
  const held = roles.filter(
    (role) => heldIds.includes(role.id) || role.legacyGlobalRole === profile.globalRole,
  )
  if (!held.length) return false
  const topLevel = Math.min(...held.map((role) => role.level))
  return roles
    .filter((role) => role.level >= topLevel)
    .some((role) => role.moduleGrants?.members?.create === true)
}

/** Create the workspace profile for either a new Auth user or an existing Google user. */
export const createMember = onCall(async (request) => {
  const actorId = request.auth?.uid
  if (!actorId) throw new HttpsError('unauthenticated', 'Sign in to create a member.')

  const email = typeof request.data?.email === 'string' ? request.data.email.trim().toLowerCase() : ''
  const displayName = typeof request.data?.displayName === 'string' ? request.data.displayName.trim() : ''
  const tempPassword = typeof request.data?.tempPassword === 'string' ? request.data.tempPassword : ''
  const requestedRoleIds = Array.isArray(request.data?.roleIds)
    ? request.data.roleIds.filter((id: unknown): id is string => typeof id === 'string')
    : []
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpsError('invalid-argument', 'Enter a valid email address.')
  }
  if (!displayName || displayName.length > 100) {
    throw new HttpsError('invalid-argument', 'Enter a member name of 1 to 100 characters.')
  }
  if (tempPassword.length < 6) throw new HttpsError('invalid-argument', 'A valid temporary password is required.')

  const db = getFirestore()
  const [actorSnap, orgSnap] = await Promise.all([
    db.doc(`users/${actorId}`).get(),
    db.doc('config/orgStructure').get(),
  ])
  if (!actorSnap.exists) throw new HttpsError('permission-denied', 'Your workspace profile was not found.')
  const roles = (orgSnap.data()?.roleHierarchy ?? []) as RoleDef[]
  const actor = actorSnap.data()!
  if (!canCreateMembers(actor, roles)) {
    throw new HttpsError('permission-denied', 'You do not have permission to create members.')
  }

  const validRoleIds = new Set<string>(roles.map((role) => role.id))
  const roleIds: string[] = [...new Set<string>(requestedRoleIds as string[])]
  if (roleIds.some((id) => !validRoleIds.has(id))) {
    throw new HttpsError('invalid-argument', 'One or more selected roles are invalid.')
  }
  if (actor.globalRole !== 'super_admin' && roles.length) {
    const basicRole = [...roles].sort((a, b) => b.level - a.level || (b.order ?? 0) - (a.order ?? 0))[0]
    if (roleIds.length !== 1 || roleIds[0] !== basicRole.id) {
      throw new HttpsError('permission-denied', 'Only a super admin can assign elevated workspace roles.')
    }
  }
  if (actor.globalRole !== 'super_admin' && roleIds.some((id) => roles.find((r) => r.id === id)?.legacyGlobalRole)) {
    throw new HttpsError('permission-denied', 'Only a super admin can assign platform admin roles.')
  }

  const existingProfiles = await db.collection('users').where('email', '==', email).limit(1).get()
  if (!existingProfiles.empty) {
    throw new HttpsError('already-exists', 'A workspace member already uses this email address.')
  }

  const auth = getAuth()
  let uid: string
  let reusedAccount = false
  try {
    const existingAuthUser = await auth.getUserByEmail(email)
    uid = existingAuthUser.uid
    reusedAccount = true
  } catch (error) {
    if ((error as { code?: string }).code !== 'auth/user-not-found') throw error
    const newUser = await auth.createUser({ email, password: tempPassword, displayName })
    uid = newUser.uid
  }

  const roleDefs = roles.filter((role) => roleIds.includes(role.id))
  const globalRole = roleDefs.some((role) => role.legacyGlobalRole === 'super_admin')
    ? 'super_admin'
    : roleDefs.some((role) => role.legacyGlobalRole === 'admin')
      ? 'admin'
      : 'user'
  const batch = db.batch()
  batch.create(db.doc(`users/${uid}`), {
    uid,
    email,
    displayName,
    displayNameLower: displayName.toLowerCase(),
    globalRole,
    roleIds,
    teamIds: [],
    ...(reusedAccount ? {} : { tempPassword }),
    createdBy: actorId,
    createdAt: FieldValue.serverTimestamp(),
  })
  batch.set(db.collection('auditEvents').doc(), {
    actorId,
    actorName: String(actor.displayName ?? actor.email ?? 'Admin'),
    action: 'user.created',
    targetType: 'user',
    targetId: uid,
    targetTitle: displayName,
    payload: { email, globalRole, roleIds, reusedAuthAccount: reusedAccount },
    createdAt: FieldValue.serverTimestamp(),
  })
  await batch.commit()
  return { uid, email, tempPassword: reusedAccount ? null : tempPassword, reusedAccount }
})
