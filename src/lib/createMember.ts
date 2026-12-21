import { getFunctions, httpsCallable } from 'firebase/functions'
import { app } from './firebase'

export interface CreateMemberResult {
  uid: string
  email: string
  tempPassword: string | null
  reusedAccount: boolean
  displayName?: string
  roleIds?: string[]
}

export function generateTempPassword(): string {
  return (
    Math.random().toString(36).slice(2, 10) +
    Math.random().toString(36).slice(2, 6).toUpperCase()
  )
}

export async function createMember(
  email: string,
  displayName: string,
  tempPassword: string,
  _adminUid: string,
  _adminName: string,
  roleIds: string[] = [],
): Promise<CreateMemberResult> {
  const call = httpsCallable<
    { email: string; displayName: string; tempPassword: string; roleIds: string[] },
    CreateMemberResult
  >(getFunctions(app), 'createMember')
  const result = await call({ email, displayName, tempPassword, roleIds })
  return result.data
}
