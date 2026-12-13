import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAllUsers } from '../hooks/useAllUsers'
import { useAllTeams } from '../hooks/useAllTeams'
import { useAuth } from '../contexts/AuthContext'
import { usePermissions } from '../hooks/usePermissions'
import AdminActionBar from '../components/admin/AdminActionBar'
import type { User } from '../types/models'

function initialsFor(u: User): string {
  const src = u.displayName || u.email || '?'
  const parts = src.split(/[\s@._-]+/).filter(Boolean)
  return parts.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || '?'
}

function Avatar({ user, size = 28 }: { user: User; size?: number }) {
  return (
    <div
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-brand-gradient-br font-semibold text-white ring-2 ring-surface"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
      title={user.displayName}
      aria-hidden
    >
      {initialsFor(user)}
    </div>
  )
}

export default function Teams() {
  const { teams, loading, error } = useAllTeams()
  const [search, setSearch] = useState('')
  const { users, getUsersByIds, searchError: profileError } = useAllUsers()
  const { profile } = useAuth()
  const { can, isAdmin } = usePermissions()
  // Role-Hierarchy module access (Teams view/create) joins the admin baseline,
  // so a configured role sees all teams and the create affordance.
  const canViewAllTeams = isAdmin || can('teams', 'view')
  const canCreateTeam = isAdmin || can('teams', 'create')

  useEffect(() => {
    if (localStorage.getItem('es_access_token')) {
      void getUsersByIds(Array.from(new Set(teams.flatMap((team) => [team.leadId, ...team.memberIds]).filter(Boolean))))
    }
  }, [teams, getUsersByIds])

  const userById = useMemo(() => {
    const m = new Map<string, User>()
    for (const u of users) m.set(u.uid, u)
    return m
  }, [users])

  const visibleTeams = useMemo(() => {
    if (canViewAllTeams || !profile) return teams
    return teams.filter((t) => t.memberIds.includes(profile.uid) || t.leadId === profile.uid)
  }, [teams, profile, canViewAllTeams])

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase()
    if (!s) return visibleTeams
    return visibleTeams.filter(
      (t) =>
        t.name.toLowerCase().includes(s) ||
        (t.description ?? '').toLowerCase().includes(s),
    )
  }, [visibleTeams, search])

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-fg">Teams</h1>
          <p className="mt-1 text-sm text-fg-subtle">
            {loading
              ? 'Loading…'
              : `${visibleTeams.length} team${visibleTeams.length === 1 ? '' : 's'}`}
          </p>
        </div>
        <AdminActionBar />
      </div>

      <div className="mb-6 max-w-sm">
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
      </div>

      {loading ? (
        <div className="rounded-2xl border border-line bg-card p-12 text-center text-fg-subtle">
          Loading teams…
        </div>
      ) : error ? (
        <div role="alert" className="rounded-2xl border border-tone-danger-bd bg-tone-danger-bg p-6 text-sm text-tone-danger-fg">Could not load teams: {error}</div>
      ) : profileError ? (
        <div role="alert" className="mb-4 rounded-xl border border-tone-danger-bd bg-tone-danger-bg p-4 text-sm text-tone-danger-fg">Could not resolve team member profiles: {profileError}</div>
      ) : visibleTeams.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-card p-12 text-center">
          <h2 className="text-lg font-medium text-fg">
            {canViewAllTeams ? 'No teams yet' : "You're not on any teams yet"}
          </h2>
          <p className="mt-2 text-sm text-fg-subtle">
            {canCreateTeam ? (
              <>
                Click <span className="font-medium text-fg-muted">+ New Team</span> to spin one up.
              </>
            ) : (
              'An admin will add you to a team.'
            )}
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-line bg-card p-12 text-center text-fg-subtle">
          No teams match your search.
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((t) => {
            const lead = userById.get(t.leadId)
            const otherMembers = t.memberIds
              .filter((uid) => uid !== t.leadId)
              .map((uid) => userById.get(uid))
              .filter(Boolean) as User[]
            const visibleMembers = otherMembers.slice(0, 4)
            const extra = Math.max(0, otherMembers.length - visibleMembers.length)

            return (
              <Link
                key={t.id}
                to={`/teams/${t.id}`}
                className="group flex flex-col rounded-2xl border border-line bg-card p-5 transition hover:border-line-strong hover:bg-fill-2"
              >
                <h3 className="text-lg font-semibold text-fg group-hover:text-fg">
                  {t.name}
                </h3>
                {t.status === 'deactivated' && (
                  <span className="mt-1 w-fit rounded-full border border-tone-warn-bd bg-tone-warn-bg px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-tone-warn-fg">
                    Deactivated
                  </span>
                )}
                {t.description && (
                  <p className="mt-1 line-clamp-2 text-sm text-fg-subtle">{t.description}</p>
                )}

                <div className="mt-4 flex items-center gap-2 text-xs text-fg-muted">
                  {lead ? (
                    <>
                      <Avatar user={lead} size={22} />
                      <span className="truncate">
                        <span className="text-fg-muted">{lead.displayName}</span>
                        <span className="ml-1 text-fg-subtle">· Lead</span>
                      </span>
                    </>
                  ) : (
                    <span className="text-fg-subtle">No lead</span>
                  )}
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-line-subtle pt-4">
                  <div className="flex items-center">
                    {visibleMembers.length === 0 ? (
                      <span className="text-xs text-fg-subtle">No other members</span>
                    ) : (
                      <div className="flex -space-x-2">
                        {visibleMembers.map((m) => (
                          <Avatar key={m.uid} user={m} size={24} />
                        ))}
                        {extra > 0 && (
                          <div
                            className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-line bg-fill-4 text-[10px] font-semibold text-fg-muted ring-2 ring-surface"
                            aria-hidden
                          >
                            +{extra}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="text-xs text-fg-subtle">
                    {t.memberIds.length} member{t.memberIds.length === 1 ? '' : 's'}
                    <span className="mx-2 text-fg-faint">·</span>
                    {t.projectIds?.length ?? 0} project
                    {(t.projectIds?.length ?? 0) === 1 ? '' : 's'}
                  </div>
                </div>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
