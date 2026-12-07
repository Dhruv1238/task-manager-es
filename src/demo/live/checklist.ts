import { Check, Gavel, ListChecks, Package, Paperclip, PenLine, Scissors, Stamp, TextCursorInput } from 'lucide-react'
import type { ChecklistItem, ChecklistKind, SubmissionChecklist } from '../api/types'

// Live mode: the submission checklist ("Before you submit") as the panel groups and counts it.

// What the team can clear on this screen comes first (files, blanks), then what is done by hand.
export const KIND_ORDER: ChecklistKind[] = ['unembedded', 'blank', 'sign_every_page', 'stamp_paper', 'notary', 'physical_original', 'compliance', 'approval', 'separate']
export const KIND_META: Record<ChecklistKind, { label: string; icon: typeof PenLine }> = {
  sign_every_page: { label: 'Signatures', icon: PenLine },
  stamp_paper: { label: 'Stamp paper', icon: Stamp },
  notary: { label: 'Notary', icon: Gavel },
  physical_original: { label: 'Originals to send', icon: Package },
  blank: { label: 'Blanks to fill', icon: TextCursorInput },
  unembedded: { label: 'Files to insert', icon: Paperclip },
  compliance: { label: 'Not in the compliance statement', icon: ListChecks },
  approval: { label: 'Approvals', icon: Check },
  separate: { label: 'Submitted separately', icon: Scissors },
}

/** The checklist as the panel lists it: groups in a fixed order, and the step count of what is listed (a kind it does not know is not counted). */
export function checklistGroups(checklist: SubmissionChecklist | null) {
  const items = checklist?.items ?? []
  const groups = KIND_ORDER.map((k) => ({ kind: k, rows: items.filter((i) => i.kind === k) })).filter((g) => g.rows.length > 0)
  const total = groups.reduce((n, g) => n + g.rows.length, 0)
  const countsLine = groups.map((g) => `${g.rows.length} ${KIND_META[g.kind].label.toLowerCase()}`).join(' · ')
  return { groups, total, countsLine }
}

// ── The compact strip ──────────────────────────────────────────────────────

/** "23 things left before this can be submitted". */
export const leftLine = (total: number): string => `${total} ${total === 1 ? 'thing' : 'things'} left before this can be submitted`

// A row's title often repeats its group's name ("Insert: …" under Files to insert): the row drops it.
const GROUP_PREFIX = /^(insert|not in the compliance statement)\s*:\s*/i
/** The row's title as its one line shows it. */
export const rowTitle = (row: Pick<ChecklistItem, 'title'>): string => row.title.replace(GROUP_PREFIX, '').trim() || row.title

/** What the strip needs to know of a document to offer the right action. */
export interface RowDoc {
  key: string
  status: string
  drafted: boolean
}

/** The one action that moves a row forward; none for what is only done by hand (a compliance gap, a separate envelope). */
export type RowAction =
  /** Opens the file picker and uploads the file for exactly this document. */
  | { kind: 'attach'; docKey: string; label: 'Attach file' | 'Replace file' }
  /** Selects the document in the list, with its editing choices open. */
  | { kind: 'edit'; docKey: string; label: 'Write it' | 'Edit' }
  /** Selects the first draft still to approve. */
  | { kind: 'review'; docKey: string; label: 'Review' }
  /** Selects the document in the list. */
  | { kind: 'show'; docKey: string; label: 'Show' }
  /** Goes to the Team sub-view, where the person's CV is. */
  | { kind: 'cv'; label: 'Open CV' }

/** The team section's key in the pack (`TEAM_KEY` in pack/model.ts). */
const TEAM = 'sys:team'

export function rowAction(row: ChecklistItem, docs: ReadonlyMap<string, RowDoc>): RowAction | null {
  if (row.id.startsWith('cv-') || row.keys.includes(TEAM)) return { kind: 'cv', label: 'Open CV' }
  const known = row.keys.map((k) => docs.get(k)).filter((d): d is RowDoc => Boolean(d))
  const first = known[0]
  if (!first) return null
  switch (row.kind) {
    case 'unembedded':
      return { kind: 'attach', docKey: first.key, label: first.status === 'attached' ? 'Replace file' : 'Attach file' }
    case 'approval':
      return { kind: 'review', docKey: (known.find((d) => d.status === 'draft') ?? first).key, label: 'Review' }
    case 'blank':
      return { kind: 'edit', docKey: first.key, label: first.drafted ? 'Edit' : 'Write it' }
    case 'compliance':
    case 'separate':
      return null
    default:
      return { kind: 'show', docKey: first.key, label: 'Show' }
  }
}

/** What the strip asks of the page. */
export interface StripActions {
  /** Opens the file picker for exactly this document and uploads what is picked. */
  onAttach: (docKey: string) => void
  /** Selects the document in the list with its editing choices open. */
  onEdit: (docKey: string) => void
  /** Selects the document in the list. */
  onShow: (docKey: string) => void
  /** Goes to the Team sub-view. */
  onOpenCv: () => void
}

/** Does what a row's button does. */
export const runRowAction = (a: RowAction, on: StripActions) => {
  if (a.kind === 'attach') on.onAttach(a.docKey)
  else if (a.kind === 'edit') on.onEdit(a.docKey)
  else if (a.kind === 'cv') on.onOpenCv()
  else on.onShow(a.docKey)
}

/**
 * The rows still open. A file the service has just stored clears its "insert" row at once, before
 * the next check comes back (`stored` holds the keys of documents with a stored file).
 */
export function openChecklist(checklist: SubmissionChecklist | null, stored: ReadonlySet<string>): SubmissionChecklist | null {
  if (!checklist || !stored.size) return checklist
  const items = checklist.items.filter((i) => !(i.kind === 'unembedded' && i.keys.length > 0 && i.keys.every((k) => stored.has(k))))
  return items.length === checklist.items.length ? checklist : { ...checklist, items }
}

/** A pack edit refetches the checklist once edits pause this long (each check reads the past-work section on the service). */
export const CHECKLIST_WAIT_MS = 800

