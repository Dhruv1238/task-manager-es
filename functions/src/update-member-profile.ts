import { getAuth } from 'firebase-admin/auth'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'
import { HttpsError, onCall } from 'firebase-functions/v2/https'
import * as logger from 'firebase-functions/logger'

/** Keep Firebase Auth and the searchable Firestore profile in sync. */
export const updateMemberProfile = onCall(async (request) => {
  const actorId = request.auth?.uid
  if (!actorId) throw new HttpsError('unauthenticated', 'Sign in to update a member.')

  const db = getFirestore()
  const actorSnap = await db.doc(`users/${actorId}`).get()
  if (actorSnap.data()?.globalRole !== 'super_admin') {
    throw new HttpsError('permission-denied', 'Only a super admin can edit member profiles.')
  }

  const uid = typeof request.data?.uid === 'string' ? request.data.uid : ''
  const displayName = typeof request.data?.displayName === 'string' ? request.data.displayName.trim() : ''
  const email = typeof request.data?.email === 'string' ? request.data.email.trim().toLowerCase() : ''
  if (!uid || !displayName || displayName.length > 100) {
    throw new HttpsError('invalid-argument', 'Enter a member name of 1 to 100 characters.')
  }
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpsError('invalid-argument', 'Enter a valid email address.')
  }

  const memberRef = db.doc(`users/${uid}`)
  const memberSnap = await memberRef.get()
  if (!memberSnap.exists) throw new HttpsError('not-found', 'Member profile not found.')
  const previousEmail = String(memberSnap.data()?.email ?? '').toLowerCase()
  const previousName = String(memberSnap.data()?.displayName ?? '')
  try {
    if (email !== previousEmail || displayName !== previousName) {
      await getAuth().updateUser(uid, { email, displayName })
    }
  } catch (error) {
    const code = (error as { code?: string }).code
    logger.error('updateMemberProfile: Firebase Auth update failed', {
      uid,
      actorId,
      code,
      error,
    })
    if (code === 'auth/email-already-exists') {
      throw new HttpsError('already-exists', 'That email is already in use by another account.')
    }
    if (code === 'auth/user-not-found') throw new HttpsError('not-found', 'Firebase account not found.')
    throw new HttpsError('internal', 'Could not update the member login email.')
  }

  const batch = db.batch()
  batch.update(memberRef, {
    email,
    displayName,
    displayNameLower: displayName.toLowerCase(),
    profileUpdatedAt: FieldValue.serverTimestamp(),
    profileUpdatedBy: actorId,
  })
  batch.set(db.collection('auditEvents').doc(), {
    actorId,
    actorName: String(actorSnap.data()?.displayName ?? actorSnap.data()?.email ?? 'Super Admin'),
    action: 'user.profile_updated',
    targetType: 'user',
    targetId: uid,
    targetTitle: displayName,
    payload: { fromName: previousName, toName: displayName, fromEmail: previousEmail, toEmail: email },
    createdAt: FieldValue.serverTimestamp(),
  })
  try {
    await batch.commit()
  } catch (error) {
    logger.error('updateMemberProfile: Firestore profile/audit write failed', {
      uid,
      actorId,
      error,
    })
    // Keep the Auth identity aligned if the profile document could not be saved.
    if (email !== previousEmail || displayName !== previousName) {
      try {
        await getAuth().updateUser(uid, { email: previousEmail, displayName: previousName })
      } catch (rollbackError) {
        logger.error('updateMemberProfile: Auth rollback failed', { uid, actorId, rollbackError })
      }
    }
    throw new HttpsError('internal', 'Profile save failed. Check the function logs for details.')
  }
  return { uid, email, displayName }
})
