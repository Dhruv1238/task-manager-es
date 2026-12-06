import { useMemo, useSyncExternalStore } from 'react'
import type { PastJobFile, PastWorkCriterion, ProofPick } from '../api/types'
import type { PastWorkGroupLine, PastWorkJobLine, PastWorkPreview } from '../pack/model'
import { clientName } from './pastWork'

/**
 * Live mode: which picked past jobs go into the bid pack, worked out the way the service does it
 * (`load_pack_past_work` in hive_intel/archive/packwork.py) so the Documents list and the preview
 * agree with the file: one group per requirement that has picks, each job once in order of first
 * appearance, a job left out when its work order is not stored. Only print-safe pick fields are
 * read (title, client, order number and date, value, certificate kind and date); never the
 * picker's reasons, warnings or notes.
 *
 * The Past work panel owns the listing; it publishes each answer here (`pastWorkPicks`) so the
 * Documents tab can read it without fetching it again.
 */

export interface PackWorkSelection extends PastWorkPreview {
  /** Picked jobs the file cannot enclose (no stored work order), by first appearance. */
  leftOut: { jobId: string; title: string }[]
}

export const NO_PACK_WORK: PackWorkSelection = Object.freeze({ groups: [], jobs: [], leftOut: [] }) as PackWorkSelection

/** "30.10.2026", as the company's bids print dates; "" for anything that is not an ISO day. */
export function bidDate(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '')
  return m ? `${m[3]}.${m[2]}.${m[1]}` : ''
}

// The order number's label as the order calls itself, by the job's document kind (as the service prints it).
const ORDER_NO_LABELS: Record<string, string> = {
  'work-order': 'WO No.',
  'release-order': 'RO No.',
  'purchase-order': 'PO No.',
  'letter-of-award': 'LoA No.',
  'gem-contract': 'GeM Contract No.',
  agreement: 'Agreement No.',
}
// An order number that already says what it is ("F. No. 12/3", "No. 45", "Ref: ...").
const LABELLED_NO = /^\W*(?:[A-Z]{1,3}\.?\s*)?(?:No|Ref|Reference)\b/i
const CERTIFICATE_LABELS: Record<string, string> = {
  completion: 'Completion certificate',
  satisfactory: 'Satisfactory completion certificate',
  appreciation: 'Appreciation letter',
  experience: 'Experience certificate',
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim()

/** "WO No. X dated 08.06.2026" (the label after the job's document kind; none when the number carries its own), either half alone, or "". */
export function orderRef(pick: ProofPick): string {
  const job = pick.job
  let no = collapse(job.orderNo ?? '')
  const date = bidDate(job.orderDate)
  if (no && !LABELLED_NO.test(no)) no = `${ORDER_NO_LABELS[job.docKind ?? ''] ?? 'Order No.'} ${no}`
  if (no && date) return `${no} dated ${date}`
  return date ? `Dated ${date}` : no
}

/** The job's files as the service encloses them: the order file first (the pick's order, else the primary file). */
export function jobFiles(pick: ProofPick): PastJobFile[] {
  const files = [...pick.job.files]
  let first = pick.order ? files.findIndex((f) => f.sha256 === pick.order?.sha256) : -1
  if (first < 0) first = files.findIndex((f) => f.isPrimary)
  if (first > 0) files.unshift(...files.splice(first, 1))
  return files
}

/** A job the file can enclose: its order file (the first of `jobFiles`) is stored. */
export function enclosable(pick: ProofPick): boolean {
  return Boolean(jobFiles(pick)[0]?.url)
}

const certificateText = (kind: string | null | undefined, date: string | null | undefined) => {
  const label = CERTIFICATE_LABELS[kind ?? ''] ?? 'Certificate'
  const day = bidDate(date)
  return day ? `${label} dated ${day}` : label
}

/** The job's own record says the pick's certificate is self-issued (the file never encloses one). */
const selfIssued = (pick: ProofPick): boolean => pick.job.certificates.some((c) => c.sha256 === pick.certificate?.sha256 && c.selfIssued)

/** Whether a page of a whole file (1-based) is among the enclosed `pages` ("3-5", "1-2, 4"); all of them when none are given. */
function withinPages(pages: string | null, page: number | null | undefined): boolean {
  const spec = (pages ?? '').trim()
  if (!spec || typeof page !== 'number' || !Number.isInteger(page)) return true
  return spec.split(',').some((part) => {
    const m = /^\s*(\d{1,5})\s*(?:[-–]\s*(\d{1,5})\s*)?$/.exec(part)
    if (!m) return false
    const first = Number(m[1])
    return page >= first && page <= Number(m[2] ?? first)
  })
}

/**
 * The certificate line, as the service decides it: the pick's certificate when the file encloses
 * it (one of the job's stored files, or a separate stored file) and it is not self-issued; else a
 * certificate printed in an enclosed file of the job, on an enclosed page; "" otherwise.
 */
export function certificateLine(pick: ProofPick): string {
  const files = jobFiles(pick)
  const enclosed = new Map(files.filter((f) => Boolean(f.url)).map((f) => [f.sha256, f]))
  const cert = pick.certificate
  if (cert && enclosed.has(cert.sha256)) {
    if (!selfIssued(pick)) return certificateText(cert.kind, cert.date)
  } else if (cert?.sha256 && !files.some((f) => f.sha256 === cert.sha256) && !selfIssued(pick) && cert.url) {
    return certificateText(cert.kind, cert.date)
  }
  const embedded = pick.job.embeddedCertificate
  const holder = pick.embeddedCertificateFile
  const file = holder ? enclosed.get(holder.sha256) : undefined
  if (embedded && holder && file && withinPages(file.pages, holder.page ?? embedded.page)) return certificateText(embedded.kind, embedded.date)
  return ''
}

/** The section from the listing's requirements; context wording and requirements with no picks add nothing. */
export function packWorkFromCriteria(criteria: readonly PastWorkCriterion[] | null | undefined): PackWorkSelection {
  if (!criteria?.length) return NO_PACK_WORK
  // Each job once, by its first pick (as the service reads it), in order of first appearance.
  const firstPick = new Map<string, ProofPick>()
  const groupIds: { c: PastWorkCriterion; ids: string[] }[] = []
  for (const c of criteria) {
    if (c.isRequirement === false || !c.picks.length) continue
    const ids: string[] = []
    for (const p of c.picks) {
      const id = p.job.jobId
      if (!id) continue
      if (!firstPick.has(id)) firstPick.set(id, p)
      if (!ids.includes(id)) ids.push(id)
    }
    if (ids.length) groupIds.push({ c, ids })
  }
  const jobs: PastWorkJobLine[] = []
  const leftOut: PackWorkSelection['leftOut'] = []
  for (const [id, p] of firstPick) {
    if (!enclosable(p)) {
      leftOut.push({ jobId: id, title: p.title })
      continue
    }
    jobs.push({
      jobId: id,
      client: clientName(p.job).full,
      title: p.title,
      orderRef: orderRef(p),
      value: p.value.text,
      valueNote: p.value.compositeNote ?? '',
      certificate: certificateLine(p),
    })
  }
  const kept = new Set(jobs.map((j) => j.jobId))
  const groups: PastWorkGroupLine[] = groupIds.flatMap(({ c, ids }) => {
    const jobIds = ids.filter((id) => kept.has(id))
    return jobIds.length ? [{ requirement: collapse(c.text), clause: c.pageClause ?? '', jobIds }] : []
  })
  return jobs.length || leftOut.length ? { groups, jobs, leftOut } : NO_PACK_WORK
}

/** What the section would print, as one string: equal for two selections that put the same jobs in the same way. */
export function packWorkSignature(sel: PastWorkPreview): string {
  return JSON.stringify([sel.groups.map((g) => [g.requirement, g.clause, g.jobIds]), sel.jobs.map((j) => [j.jobId, j.title, j.orderRef, j.value, j.valueNote, j.certificate])])
}

// ── The panel's latest listing, per tender (this page's life) ──────────────

type Listener = () => void

export interface PastWorkPicks {
  get: (tenderId: string) => readonly PastWorkCriterion[] | null
  set: (tenderId: string, criteria: readonly PastWorkCriterion[] | null) => void
  subscribe: (fn: Listener) => () => void
}

export function createPastWorkPicks(): PastWorkPicks {
  const byTender = new Map<string, readonly PastWorkCriterion[] | null>()
  const listeners = new Set<Listener>()
  return {
    get: (id) => byTender.get(id) ?? null,
    set: (id, criteria) => {
      if (byTender.get(id) === criteria) return
      byTender.set(id, criteria)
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

export const pastWorkPicks: PastWorkPicks = createPastWorkPicks()

/** The jobs the bid pack will enclose for a tender, from the Past work panel's latest answer. */
export function usePackWork(tenderId: string, enabled = true): PackWorkSelection {
  const read = () => (enabled ? pastWorkPicks.get(tenderId) : null)
  const criteria = useSyncExternalStore(pastWorkPicks.subscribe, read, read)
  return useMemo(() => packWorkFromCriteria(criteria), [criteria])
}
