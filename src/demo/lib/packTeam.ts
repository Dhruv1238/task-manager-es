import { useMemo, useSyncExternalStore } from 'react'
import type { TeamRole } from '../api/types'
import type { TeamMemberLine, TeamPreview } from '../pack/model'

/**
 * Live mode: which picked people go into the bid pack's team section, worked out from the Team
 * panel's listing the way the service builds it (`build_team` in hive_intel/archive/packteam.py):
 * every picked person once, key roles first (team leader, then project manager, as the picker
 * assigns them), the other roles in the listing's order, the picks in their order within a role,
 * each person under the first role they are picked for. Only lines fit to print are read (name,
 * the role's wording, current designation, qualification, years); never the picker's reasons,
 * warnings, bid history, confidence or notes.
 *
 * The Team panel owns the listing; it publishes each answer here (`teamPicks`) so the Documents
 * tab can read it without fetching it again.
 */

export interface PackTeamSelection extends TeamPreview {
  /** Picked people with no CV on file or in a past bid, by name: the pack keeps a page to insert one (screen only). */
  toCollect: string[]
}

export const NO_PACK_TEAM: PackTeamSelection = Object.freeze({ members: [], toCollect: [] }) as PackTeamSelection

/** Role families the picker fills first, in that order (`KEY_FAMILIES` in packteam.py); every other role keeps its place. */
export const KEY_FAMILIES: readonly string[] = ['team_leader', 'project_manager']

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim()

/**
 * Years as the team table prints them (`years_text` in hive_intel/archive/packteam.py): whole
 * years, "+" for a part year ("12", "12+"), "Less than 1" under a year; "" when not counted.
 */
export function yearsText(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value < 0) return ''
  if (value < 1) return 'Less than 1'
  const whole = Math.floor(value)
  return value === whole ? String(whole) : `${whole}+`
}

/** The roles in the order the section lists their people: key families first, the rest as the listing gives them. */
export function sectionOrder<T extends Pick<TeamRole, 'family'>>(roles: readonly T[]): T[] {
  const rank = (r: T) => {
    const i = KEY_FAMILIES.indexOf(r.family)
    return i < 0 ? KEY_FAMILIES.length : i
  }
  // Array.prototype.sort is stable: equal ranks keep the listing's order
  return [...roles].sort((a, b) => rank(a) - rank(b))
}

/** The section from the listing's roles: roles with no picks add nothing. */
export function packTeamFromRoles(roles: readonly TeamRole[] | null | undefined): PackTeamSelection {
  if (!roles?.length) return NO_PACK_TEAM
  const seen = new Set<string>()
  const members: TeamMemberLine[] = []
  const toCollect: string[] = []
  for (const r of sectionOrder(roles)) {
    for (const p of r.picks) {
      if (!p.id || seen.has(p.id)) continue
      seen.add(p.id)
      members.push({
        personId: p.id,
        name: collapse(p.name),
        position: collapse(r.role),
        designation: collapse(p.designation),
        qualification: collapse(p.degree?.text ?? ''),
        years: yearsText(p.years.value),
      })
      if (p.cv.source === 'none') toCollect.push(collapse(p.name))
    }
  }
  return members.length ? { members, toCollect } : NO_PACK_TEAM
}

/** What the section would hold, as one string: equal for two selections that put the same people in the same way. */
export function packTeamSignature(sel: PackTeamSelection): string {
  return JSON.stringify([sel.members.map((m) => [m.personId, m.name, m.position, m.designation, m.qualification, m.years]), sel.toCollect])
}

// ── The panel's latest roles, per tender (this page's life) ────────────────

type Listener = () => void

export interface TeamPicks {
  get: (tenderId: string) => readonly TeamRole[] | null
  set: (tenderId: string, roles: readonly TeamRole[] | null) => void
  subscribe: (fn: Listener) => () => void
}

export function createTeamPicks(): TeamPicks {
  const byTender = new Map<string, readonly TeamRole[] | null>()
  const listeners = new Set<Listener>()
  return {
    get: (id) => byTender.get(id) ?? null,
    set: (id, roles) => {
      if (byTender.get(id) === roles) return
      byTender.set(id, roles)
      listeners.forEach((fn) => fn())
    },
    subscribe: (fn) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
  }
}

export const teamPicks: TeamPicks = createTeamPicks()

/** The people the bid pack's team section will hold for a tender, from the Team panel's latest answer. */
export function usePackTeam(tenderId: string, enabled = true): PackTeamSelection {
  const read = () => (enabled ? teamPicks.get(tenderId) : null)
  const roles = useSyncExternalStore(teamPicks.subscribe, read, read)
  return useMemo(() => packTeamFromRoles(roles), [roles])
}
