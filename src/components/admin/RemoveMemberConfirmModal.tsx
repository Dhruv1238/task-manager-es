import { useEffect, useState } from 'react'
import { FirebaseError } from 'firebase/app'
import {  getCountFromServer, query, where } from 'firebase/firestore'
import Modal from '../ui/Modal'
import { removeMemberFromTeam, tenantCol } from '../../lib/firestore'
import { useAuth } from '../../contexts/AuthContext'
import type { User } from '../../types/models'
import { setBackendGroupMember } from '../../lib/backendApi'

interface Props {
  open: boolean
  onClose: () => void
  teamId: string
  teamName: string
  member: User
}

function friendlyError(err: unknown): string {
  if (err instanceof FirebaseError) return err.message
  return err instanceof Error ? err.message : 'Something went wrong.'
}

export default function RemoveMemberConfirmModal({
  open,
  onClose,
  teamId,
  teamName,
  member,
}: Props) {
  const { user, profile } = useAuth()
  const [openTaskCount, setOpenTaskCount] = useState<number | null>(null)
  const [counting, setCounting] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) {
      setOpenTaskCount(null)
      setCounting(false)
      setSubmitting(false)
      setError(null)
      return
    }
    let cancelled = false
    if (localStorage.getItem('es_access_token')) {
      setOpenTaskCount(null)
      setCounting(false)
      return () => { cancelled = true }
    }
    setCounting(true)
    // "Open work" = non-terminal: dev_done/in_uat/ready_for_prod are still
    // undelivered work someone must absorb; cancelled is not. Served by the
    // same (assigneeId, status) composite as the previous `!=` form. Note
    // `not-in` excludes docs MISSING the field — safe: every creation path
    // writes status explicitly.
    const q = query(
      tenantCol('tasks'),
      where('assigneeId', '==', member.uid),
      where('status', 'not-in', ['done', 'cancelled']),
    )
    getCountFromServer(q)
      .then((snap) => {
        if (cancelled) return
        setOpenTaskCount(snap.data().count)
        setCounting(false)
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setError(friendlyError(e))
        setCounting(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, member.uid])

  async function handleConfirm() {
    if (!user) return
    setError(null)
    setSubmitting(true)
    try {
      const token = localStorage.getItem('es_access_token')
      if (token) {
        await setBackendGroupMember(token, teamId, member.uid, false)
        onClose()
        return
      }
      await removeMemberFromTeam({
        teamId,
        uid: member.uid,
        actorId: user.uid,
        actorName: profile?.displayName ?? user.email ?? 'Admin',
        teamName,
        memberName: member.displayName,
      })
      onClose()
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Remove member"
      description={`Remove ${member.displayName} from ${teamName}?`}
      size="md"
      closeOnBackdrop={!submitting}
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-line bg-card p-4 text-sm">
          <p className="text-fg-muted">
            Project access follows lead roles and assigned tasks, not team
            membership — they'll keep access to any project where they lead a team
            or have tasks assigned.
          </p>
          {counting ? (
            <p className="mt-2 text-xs text-fg-subtle">Checking open tasks…</p>
          ) : openTaskCount !== null && openTaskCount > 0 ? (
            <div className="mt-3 rounded-lg border border-tone-warn-bd bg-tone-warn-bg px-3 py-2 text-xs text-tone-warn-fg">
              <strong className="font-semibold">{openTaskCount} open task{openTaskCount === 1 ? '' : 's'}</strong>{' '}
              will remain assigned to {member.displayName}. Reassign them manually after the
              removal.
            </div>
          ) : openTaskCount === 0 ? (
            <p className="mt-2 text-xs text-fg-subtle">No open tasks assigned to them.</p>
          ) : null}
        </div>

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
            type="button"
            onClick={handleConfirm}
            disabled={submitting || counting}
            className="flex-1 rounded-lg border border-tone-danger-bd bg-tone-danger-bg px-4 py-3 text-sm font-medium text-tone-danger-fg transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? (
              <span className="inline-flex items-center justify-center gap-2">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-line-strong border-t-white" />
                Removing…
              </span>
            ) : (
              'Remove'
            )}
          </button>
        </div>
      </div>
    </Modal>
  )
}
