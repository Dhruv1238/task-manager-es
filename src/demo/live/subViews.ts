import type { PastWorkCriterion, TeamRole } from '../api/types'

/**
 * The Documents tab's sub-views: the document list (the default), Past work, Team and the bid
 * pack. Which one shows is kept in the URL (`?sub=`), so a link or a reload lands on the same one.
 * Past work and Team exist in live mode only; a link to one in static mode shows the documents.
 */

export type SubView = 'docs' | 'work' | 'team' | 'pack'

/** The search param (the page already uses `tab`, `view`, `queue` and `run`). */
export const SUB_PARAM = 'sub'
const WIRE: Record<Exclude<SubView, 'docs'>, string> = { work: 'past-work', team: 'team', pack: 'pack' }

export const subViewsFor = (live: boolean): SubView[] => (live ? ['docs', 'work', 'team', 'pack'] : ['docs', 'pack'])

/** The sub-view a URL asks for; the documents for anything else. */
export function readSubView(params: URLSearchParams, live: boolean): SubView {
  const raw = params.get(SUB_PARAM)
  const hit = (Object.keys(WIRE) as Exclude<SubView, 'docs'>[]).find((k) => WIRE[k] === raw)
  return hit && subViewsFor(live).includes(hit) ? hit : 'docs'
}

/** The same URL showing `next` (the default sub-view leaves no param behind). */
export function withSubView(params: URLSearchParams, next: SubView): URLSearchParams {
  const p = new URLSearchParams(params)
  if (next === 'docs') p.delete(SUB_PARAM)
  else p.set(SUB_PARAM, WIRE[next])
  return p
}

/** The small mark beside a sub-view's name: nothing yet, all covered, something open, or a plain count. */
export type SubStatus =
  | { kind: 'none' }
  | { kind: 'ok'; title: string }
  | { kind: 'open'; n: number; title: string }
  | { kind: 'count'; n: number; title: string }
  /** No number to give, but something changed (an amber dot). */
  | { kind: 'changed'; title: string }

const NONE: SubStatus = { kind: 'none' }
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Documents: how many still need a file. */
export function docsStatus(missing: number, total: number): SubStatus {
  if (!total) return NONE
  return missing > 0
    ? { kind: 'open', n: missing, title: `${plural(missing, 'document still needs', 'documents still need')} a file` }
    : { kind: 'ok', title: 'Every document has a file or a draft' }
}

/** Past work: how many requirements are short of proof (nothing until the picks are known). */
export function workStatus(criteria: readonly PastWorkCriterion[] | null): SubStatus {
  const asked = (criteria ?? []).filter((c) => c.isRequirement)
  if (!asked.length) return NONE
  const short = asked.filter((c) => c.shortfall > 0).length
  return short > 0
    ? { kind: 'open', n: short, title: `${plural(short, 'requirement is', 'requirements are')} short of past work` }
    : { kind: 'ok', title: 'Every requirement has its past work' }
}

/** Team: how many roles are not fully covered (nothing until the picks are known). */
export function teamStatus(roles: readonly TeamRole[] | null): SubStatus {
  if (!roles?.length) return NONE
  const open = roles.filter((r) => (r.covered ?? r.picks.length) < r.needed).length
  return open > 0
    ? { kind: 'open', n: open, title: `${plural(open, 'role is', 'roles are')} not fully covered` }
    : { kind: 'ok', title: 'Every role is covered' }
}

/** Bid pack: the made file's pages, with a mark when the pack changed since; before a file, what is still open in the pack. */
export function packStatus(opts: { pages: number | null; stale: boolean; open: number }): SubStatus {
  if (opts.pages) {
    return opts.stale
      ? { kind: 'changed', title: `${plural(opts.pages, 'page', 'pages')} · the pack changed since the file was made` }
      : { kind: 'count', n: opts.pages, title: `${plural(opts.pages, 'page', 'pages')} in the bid pack file` }
  }
  return opts.open > 0 ? { kind: 'open', n: opts.open, title: `${plural(opts.open, 'document', 'documents')} in the pack not ready yet` } : NONE
}
