import { Check, Gavel, ListChecks, Package, Paperclip, PenLine, Scissors, Stamp, TextCursorInput } from 'lucide-react'
import type { ChecklistKind, SubmissionChecklist } from '../api/types'

// Live mode: the submission checklist ("Before you submit") as the panel groups and counts it.

export const KIND_ORDER: ChecklistKind[] = ['sign_every_page', 'stamp_paper', 'notary', 'physical_original', 'blank', 'unembedded', 'compliance', 'approval', 'separate']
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

/** A pack edit refetches the checklist once edits pause this long (each check reads the past-work section on the service). */
export const CHECKLIST_WAIT_MS = 800

