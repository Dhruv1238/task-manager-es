import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { onSnapshot, Timestamp } from 'firebase/firestore'
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth'
import {
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore'
import { auth } from '../lib/firebase'
import { tenantCol, tenantDoc } from '../lib/firestore'
import { clearAllSyncStateForUser } from '../lib/chatSyncState'
import type { GlobalRole, User as UserProfile } from '../types/models'
import { getBackendFeatures, getCurrentUser, getEffectiveAccess, resolveAuthenticatedIdentity, sendOtp as requestOtp, verifyOtp } from '../lib/backendApi'
import type { BackendApiRecord } from '../lib/backendApi'

// Thrown during sign-in when the authenticated email has no matching record in
// the workspace. Signals the auth listener to bounce the session and surface a
// targeted message on the login screen.
class UnregisteredEmailError extends Error {
  email: string
  constructor(email: string) {
    super(`The email ${email} is not registered in this workspace.`)
    this.name = 'UnregisteredEmailError'
    this.email = email
  }
}

// Thrown during sign-in when the account has been deactivated by an admin.
// Bounces the session (same path as UnregisteredEmailError) and surfaces the
// message on the login screen. The Firestore isActive() rule is the real
// enforcement boundary; this is the UX layer.
class DeactivatedAccountError extends Error {
  constructor() {
    super('This account has been deactivated. Contact an administrator.')
    this.name = 'DeactivatedAccountError'
  }
}

type AuthContextValue = {
  user: (Partial<FirebaseUser> & { uid: string; email: string | null; displayName: string | null }) | null
  profile: UserProfile | null
  backendAccess: Record<string, unknown> | null
  backendFeatures: Record<string, unknown> | null
  loading: boolean
  signInError: string | null
  signIn: (email: string, password: string) => Promise<void>
  sendLoginOtp: (email: string) => Promise<void>
  signInWithGoogle: () => Promise<void>
  signOut: () => Promise<void>
  clearSignInError: () => void
  // Sandbox-only persona switching. In production these are always null/no-op.
  // `effectiveUid` is what permission code should read instead of authUser.uid
  // — it equals actAsUid when set, else the real auth uid.
  actAsUid: string | null
  effectiveUid: string | null
  // The profile permissions should resolve against. Equals `profile` when no
  // persona is being acted as; equals the persona's user doc when actAsUid is
  // set. usePermissions reads role + teamIds from this. Production: always
  // equals `profile`.
  effectiveProfile: UserProfile | null
  setActAs: (uid: string | null) => void
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

// Bootstrap emails — any account in this list that's the first to sign in to a
// fresh Firebase project auto-provisions as super_admin so the workspace is
// operable. After that, super_admins manage roles via /admin/members.
const BOOTSTRAP_SUPER_ADMIN_EMAILS = new Set([
  'taskmanager@ai.com',
  'dhruv.sharma1@eventstrat.ai',
])

async function upsertUserProfile(u: FirebaseUser): Promise<UserProfile> {
  const ref = tenantDoc('users', u.uid)
  const snap = await getDoc(ref)
  if (snap.exists()) {
    const data = snap.data() as UserProfile
    if (data.status === 'deactivated') throw new DeactivatedAccountError()
    return data
  }

  const email = u.email ?? ''
  const isBootstrap = BOOTSTRAP_SUPER_ADMIN_EMAILS.has(email.toLowerCase())

  // Sandbox: every visitor is the implicit super_admin of their own /sandbox/
  // subtree, so unknown emails should never bounce. sandboxBoot.runPhaseA also
  // writes this doc, but the two listeners race — we may land here first.
  // Both writes are byte-equivalent for the role/teamIds fields, so the
  // last-write-wins outcome is consistent either way.
  if (__IS_SANDBOX__) {
    const displayName = u.displayName ?? email.split('@')[0] ?? 'You'
    await setDoc(ref, {
      uid: u.uid,
      email,
      displayName,
      displayNameLower: displayName.toLowerCase(),
      ...(u.photoURL ? { photoURL: u.photoURL } : {}),
      globalRole: 'super_admin',
      teamIds: [],
      createdAt: serverTimestamp(),
    })
    const resolved = await getDoc(ref)
    return resolved.data() as UserProfile
  }

  // Bridge for Google sign-in: an admin-provisioned user has a Firestore doc
  // keyed by their email/password uid. Their Google identity gets a different
  // uid, so look up by email and copy role/team data into a doc keyed by the
  // new uid. The legacy doc is left in place — its uid may still be referenced
  // by createdBy/teamId fields elsewhere.
  if (email) {
    const matches = await getDocs(
      query(tenantCol('users'), where('email', '==', email)),
    )
    const existing = matches.docs[0]?.data() as UserProfile | undefined
    if (existing) {
      await setDoc(ref, {
        uid: u.uid,
        email,
        displayName: existing.displayName ?? u.displayName ?? email.split('@')[0] ?? 'User',
        photoURL: u.photoURL ?? existing.photoURL,
        globalRole: existing.globalRole,
        teamIds: existing.teamIds ?? [],
        // Carry activation state across the email→Google uid bridge, otherwise a
        // deactivated user could slip in via a fresh (status-less) Google doc.
        ...(existing.status ? { status: existing.status } : {}),
        ...(existing.deactivatedAt ? { deactivatedAt: existing.deactivatedAt } : {}),
        ...(existing.deactivatedBy ? { deactivatedBy: existing.deactivatedBy } : {}),
        createdAt: serverTimestamp(),
      })
      if (existing.status === 'deactivated') throw new DeactivatedAccountError()
      const resolved = await getDoc(ref)
      return resolved.data() as UserProfile
    }
  }

  if (!isBootstrap) {
    throw new UnregisteredEmailError(email)
  }

  await setDoc(ref, {
    uid: u.uid,
    email,
    displayName: u.displayName ?? email.split('@')[0] ?? 'User',
    globalRole: 'super_admin',
    teamIds: [],
    createdAt: serverTimestamp(),
  })
  const resolved = await getDoc(ref)
  return resolved.data() as UserProfile
}

async function resolveBackendUser(accessToken: string, raw: BackendApiRecord, fallbackEmail = '') {
  const identity = await resolveAuthenticatedIdentity(accessToken, raw, fallbackEmail)
  const uid = identity.userId
  const email = identity.email
  const globalRole: GlobalRole = raw.globalRole === 'super_admin' || raw.globalRole === 'admin' || raw.globalRole === 'horizontal_lead'
    ? raw.globalRole
    : 'user'
  const createdAt = typeof raw.createdAt === 'string' || typeof raw.createdAt === 'number'
    ? Timestamp.fromDate(new Date(raw.createdAt))
    : Timestamp.now()
  return {
    uid,
    email,
    displayName: identity.displayName,
    globalRole,
    teamIds: Array.isArray(raw.teamIds) ? raw.teamIds.filter((teamId): teamId is string => typeof teamId === 'string') : [],
    createdAt,
    ...(typeof raw.photoURL === 'string' ? { photoURL: raw.photoURL } : {}),
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthContextValue['user']>(null)
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [loading, setLoading] = useState(() => Boolean(localStorage.getItem('es_access_token')) || __IS_SANDBOX__)
  const [signInError, setSignInError] = useState<string | null>(null)
  const [actAsUid, setActAsState] = useState<string | null>(null)
  const [personaProfile, setPersonaProfile] = useState<UserProfile | null>(null)
  const [backendAccess, setBackendAccess] = useState<Record<string, unknown> | null>(null)
  const [backendFeatures, setBackendFeatures] = useState<Record<string, unknown> | null>(null)
  const [backendSession, setBackendSession] = useState(() => Boolean(localStorage.getItem('es_access_token')))

  useEffect(() => {
    const token = localStorage.getItem('es_access_token')
    if (!token) return
    Promise.all([getCurrentUser(token), getEffectiveAccess(token), getBackendFeatures(token)]).then(async ([raw, access, features]) => {
      const u = await resolveBackendUser(token, raw, localStorage.getItem('es_user_email') ?? '')
      setUser(u)
      setProfile(u)
      setBackendAccess(access)
      setBackendFeatures(features)
    }).catch((err) => {
      localStorage.removeItem('es_access_token')
      localStorage.removeItem('es_refresh_token')
      localStorage.removeItem('es_user_email')
      setUser(null)
      setProfile(null)
      setBackendSession(false)
      setBackendAccess(null)
      setBackendFeatures(null)
      setSignInError(err instanceof Error ? err.message : 'Could not restore session.')
    })
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    const expire = () => {
      localStorage.removeItem('es_user_email')
      setUser(null)
      setProfile(null)
      setBackendSession(false)
      setBackendAccess(null)
      setBackendFeatures(null)
      setSignInError('Your session expired. Please sign in again.')
    }
    window.addEventListener('backend-session-expired', expire)
    return () => window.removeEventListener('backend-session-expired', expire)
  }, [])

  // Sandbox persona-doc subscription. When actAsUid is set, stream the
  // persona's user doc so `effectiveProfile` reflects their role + team
  // membership. usePermissions reads from effectiveProfile, so this is how
  // switching personas actually flips what the UI shows.
  useEffect(() => {
    if (!__IS_SANDBOX__) return
    if (!actAsUid) {
      setPersonaProfile(null)
      return
    }
    const ref = tenantDoc('users', actAsUid)
    return onSnapshot(ref, (snap) => {
      setPersonaProfile(snap.exists() ? (snap.data() as UserProfile) : null)
    })
  }, [actAsUid])

  useEffect(() => {
    if (!__IS_SANDBOX__) return
    return onAuthStateChanged(auth, async (u) => {
      if (!u) {
        setUser(null)
        setProfile(null)
        setLoading(false)
        return
      }
      try {
        const p = await upsertUserProfile(u)
        setSignInError(null)
        setUser(u)
        setProfile(p)
      } catch (err) {
        if (err instanceof UnregisteredEmailError || err instanceof DeactivatedAccountError) {
          setSignInError(err.message)
        } else {
          setSignInError(err instanceof Error ? err.message : 'Sign-in failed.')
        }
        setUser(null)
        setProfile(null)
        await signOut(auth)
      } finally {
        setLoading(false)
      }
    })
  }, [])

  // Live subscription to the signed-in user's own doc. Keeps `profile` fresh
  // and — critically — bounces the session the instant an admin deactivates the
  // account mid-session, rather than waiting for a reload. The self-read
  // Firestore rule keeps this listener alive even once isActive() would deny
  // everything else. Mirrors the sandbox persona-doc listener above.
  useEffect(() => {
    const uid = user?.uid
    if (!uid || backendSession) return
    return onSnapshot(tenantDoc('users', uid), (snap) => {
      if (!snap.exists()) return
      const p = snap.data() as UserProfile
      if (p.status === 'deactivated') {
        setSignInError('This account has been deactivated. Contact an administrator.')
        void signOut(auth)
        return
      }
      setProfile(p)
    })
  }, [user?.uid, backendSession])

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      profile,
      backendAccess,
      backendFeatures,
      loading,
      signInError,
      sendLoginOtp: async (email) => { setSignInError(null); await requestOtp(email) },
        signIn: async (email, otp) => {
        setSignInError(null)
          if (!otp) { await requestOtp(email); return }
          const session = await verifyOtp(email, otp)
          localStorage.setItem('es_access_token', session.accessToken)
          localStorage.setItem('es_user_email', email)
          if (session.refreshToken) localStorage.setItem('es_refresh_token', session.refreshToken)
          const [raw, access, features] = await Promise.all([getCurrentUser(session.accessToken), getEffectiveAccess(session.accessToken), getBackendFeatures(session.accessToken)])
          const u = await resolveBackendUser(session.accessToken, raw, email)
          setBackendSession(true)
          setUser(u)
          setProfile(u)
          setBackendAccess(access)
          setBackendFeatures(features)
      },
      signInWithGoogle: async () => {
        setSignInError(null)
        if (!__IS_SANDBOX__) throw new Error('Google sign-in is not connected to UMS yet.')
        const provider = new GoogleAuthProvider()
        provider.setCustomParameters({ prompt: 'select_account' })
        await signInWithPopup(auth, provider)
      },
      signOut: async () => {
        // Drop this device's chat high-water marks for the outgoing user so a
        // different login on the same device gets a fresh sync state.
        const uid = user?.uid
        if (uid) clearAllSyncStateForUser(uid)
        localStorage.removeItem('es_access_token')
        localStorage.removeItem('es_refresh_token')
        localStorage.removeItem('es_user_email')
        setUser(null)
        setProfile(null)
        setBackendSession(false)
        setBackendAccess(null)
        setBackendFeatures(null)
        if (__IS_SANDBOX__) await signOut(auth)
      },
      clearSignInError: () => setSignInError(null),
      actAsUid,
      effectiveUid: __IS_SANDBOX__ ? (actAsUid ?? user?.uid ?? null) : (user?.uid ?? null),
      effectiveProfile: __IS_SANDBOX__ && actAsUid ? (personaProfile ?? profile) : profile,
      setActAs: (uid: string | null) => {
        // Hard-gated on the build flag so production bundles tree-shake the
        // state setter call entirely.
        if (!__IS_SANDBOX__) return
        setActAsState(uid)
      },
    }),
    [user, profile, backendAccess, backendFeatures, loading, signInError, actAsUid, personaProfile],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
