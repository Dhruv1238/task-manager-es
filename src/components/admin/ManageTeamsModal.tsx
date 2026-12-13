import { useEffect, useMemo, useState } from 'react'
import { FirebaseError } from 'firebase/app'
import Modal from '../ui/Modal'
import { useAllTeams } from '../../hooks/useAllTeams'
import { useAllUsers } from '../../hooks/useAllUsers'
import { useAuth } from '../../contexts/AuthContext'
import { setProjectTeams } from '../../lib/firestore'
import NewTeamModal from './NewTeamModal'
import type { Team } from '../../types/models'
import { setBackendProjectTeams } from '../../lib/backendApi'
import { usePermissions } from '../../hooks/usePermissions'

interface Props {
  open: boolean
  onClose: () => void
  projectId: string
  projectTitle: string
  // Phase 2d: owner retired. accessKeys recomputes from role holders + creator,
  // so the modal forwards the project's current roleAssignments + createdBy.
  roleAssignments?: Record<string, string | string[]>
  createdBy?: string
  currentTeamIds: string[]
}

function friendlyError(err: unknown): string {
  if (err instanceof FirebaseError) return err.message
  return err instanceof Error ? err.message : 'Something went wrong.'
}

function CheckIcon({ checked }: { checked: boolean }) {
  return (
    <div
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
        checked
          ? 'border-purple-400/70 bg-brand-gradient-br'
          : 'border-line-strong bg-fill-2'
      }`}
      aria-hidden
    >
      {checked && (
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-fg"
        >
          <polyline points="20 6 9 17 4 12" />
        </svg>
      )}
    </div>
  )
}

export default function ManageTeamsModal({
  open,
  onClose,
  projectId,
  projectTitle,
  roleAssignments,
  createdBy,
  currentTeamIds,
}: Props) {
  const { teams } = useAllTeams()
  const { users } = useAllUsers()
  const { user, profile } = useAuth()
  const { isAdmin, can } = usePermissions()
  const canManageTeams = isAdmin || can('teams', 'update')

  const [selected, setSelected] = useState<Set<string>>(new Set(currentTeamIds))
  const [search, setSearch] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [newTeamOpen, setNewTeamOpen] = useState(false)

  useEffect(() => {
    if (open) {
      setSelected(new Set(currentTeamIds))
      setSearch('')
      setError(null)
      setSubmitting(false)
    }
  }, [open, currentTeamIds])

  const userById = useMemo(() => {
    const m = new Map<string, string>()
    for (const u of users) m.set(u.uid, u.displayName)
    return m
  }, [users])

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase()
    return teams.filter((team) => team.status !== 'deactivated').filter(
      (t) => !s ||
        t.name.toLowerCase().includes(s) ||
        (t.description ?? '').toLowerCase().includes(s),
    )
  }, [teams, search])

  const selectedInactiveTeams = useMemo(
    () => teams.filter((team) => team.status === 'deactivated' && selected.has(team.id)),
    [teams, selected],
  )

  const activeTeamCount = useMemo(
    () => teams.filter((team) => team.status !== 'deactivated').length,
    [teams],
  )

  function toggle(teamId: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(teamId)) next.delete(teamId)
      else next.add(teamId)
      return next
    })
  }

  function handleCreatedInline(teamId: string) {
    setSelected((prev) => new Set(prev).add(teamId))
  }

  const previousSet = useMemo(() => new Set(currentTeamIds), [currentTeamIds])
  const hasChanges = useMemo(() => {
    if (selected.size !== previousSet.size) return true
    for (const id of selected) if (!previousSet.has(id)) return true
    return false
  }, [selected, previousSet])

  async function handleSave() {
    if (!user) return
    setError(null)
    setSubmitting(true)
    try {
      const token = localStorage.getItem('es_access_token')
      if (token) {
        await setBackendProjectTeams(token, projectId, Array.from(selected))
        onClose()
        return
      }
      await setProjectTeams({
        projectId,
        projectTitle,
        roleAssignments,
        createdBy,
        previousTeamIds: currentTeamIds,
        newTeamIds: Array.from(selected),
        actorId: user.uid,
        actorName: profile?.displayName ?? user.email ?? 'Admin',
      })
      onClose()
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="Manage teams"
        description="Pick which global teams work on this project."
        size="lg"
        closeOnBackdrop={!submitting}
      >
        <div className="space-y-4">
          <div className="relative">
            <svg
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search teams"
              className="w-full rounded-lg border border-line bg-fill-2 py-2.5 pl-9 pr-4 text-sm text-fg placeholder:text-fg-faint outline-none transition focus:border-brand-edge focus:bg-fill-3 focus:ring-2 focus:ring-brand-ring"
            />
          </div>

          {selectedInactiveTeams.length > 0 && (
            <div className="rounded-xl border border-tone-warn-bd bg-tone-warn-bg/40 p-3">
              <p className="mb-2 text-xs font-medium text-tone-warn-fg">
                Inactive teams already on this project. Uncheck to remove them.
              </p>
              <div className="space-y-1">
                {selectedInactiveTeams.map((team) => (
                  <button
                    key={team.id}
                    type="button"
                    onClick={() => toggle(team.id)}
                    className="flex w-full items-center justify-between rounded-lg px-2 py-2 text-left text-sm transition hover:bg-tone-warn-bg"
                  >
                    <span className="text-fg">{team.name}</span>
                    <CheckIcon checked />
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="overflow-hidden rounded-xl border border-line bg-card">
            <div className="max-h-72 overflow-y-auto">
              {activeTeamCount === 0 ? (
                <div className="px-4 py-10 text-center text-sm text-fg-subtle">
                  No active teams available.
                </div>
              ) : filtered.length === 0 ? (
                <div className="px-4 py-10 text-center text-sm text-fg-subtle">
                  No teams match your search.
                </div>
              ) : (
                <ul className="divide-y divide-line-subtle">
                  {filtered.map((t: Team) => {
                    const isSelected = selected.has(t.id)
                    const leadName = userById.get(t.leadId) ?? '—'
                    return (
                      <li key={t.id}>
                        <button
                          type="button"
                          onClick={() => toggle(t.id)}
                          className={`flex w-full items-start gap-3 px-4 py-3 text-left transition ${
                            isSelected ? 'bg-brand-soft' : 'hover:bg-fill-2'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-fg">{t.name}</div>
                            {t.description && (
                              <div className="mt-0.5 line-clamp-1 text-xs text-fg-subtle">
                                {t.description}
                              </div>
                            )}
                            <div className="mt-1 text-xs text-fg-subtle">
                              Lead: {leadName} ·{' '}
                              {t.memberIds.length} member
                              {t.memberIds.length === 1 ? '' : 's'}
                            </div>
                          </div>
                          <CheckIcon checked={isSelected} />
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
            {canManageTeams && (
              <button
                type="button"
                onClick={() => setNewTeamOpen(true)}
                className="flex w-full items-center gap-2 border-t border-line bg-fill-1 px-4 py-3 text-sm font-medium text-brand transition hover:bg-fill-2 hover:text-brand"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                Create new team
              </button>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-tone-danger-bd bg-tone-danger-bg px-4 py-3 text-sm text-tone-danger-fg"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-between pt-2 text-xs text-fg-subtle">
            <span>
              {selected.size} team{selected.size === 1 ? '' : 's'} selected
            </span>
          </div>

          <div className="flex gap-3">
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
              onClick={handleSave}
              disabled={submitting || !hasChanges}
              className="flex-1 rounded-lg bg-brand-gradient px-4 py-3 text-sm font-medium text-white shadow-lg shadow-purple-900/40 transition hover-brand-gradient disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? (
                <span className="inline-flex items-center justify-center gap-2">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-line-strong border-t-white" />
                  Saving…
                </span>
              ) : (
                'Save changes'
              )}
            </button>
          </div>
        </div>
      </Modal>

      <NewTeamModal
        open={newTeamOpen}
        onClose={() => setNewTeamOpen(false)}
        onCreated={handleCreatedInline}
      />
    </>
  )
}
