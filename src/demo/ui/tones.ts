import type { ComplianceStatus, DocStatus, Verdict } from '../data/types'

export type Tone =
  | 'info'
  | 'success'
  | 'warn'
  | 'danger'
  | 'brandtone'
  | 'accent'
  | 'cool'
  | 'mint'
  | 'neutral'
  | 'orange'
  | 'yellow'
  | 'pink'

// Literal class maps so Tailwind's scanner sees every utility we rely on.
export const PILL: Record<Tone, string> = {
  info: 'pill-info',
  success: 'pill-success',
  warn: 'pill-warn',
  danger: 'pill-danger',
  brandtone: 'pill-brandtone',
  accent: 'pill-accent',
  cool: 'pill-cool',
  mint: 'pill-mint',
  neutral: 'pill-neutral',
  orange: 'pill-orange',
  yellow: 'pill-yellow',
  pink: 'pill-pink',
}
export const DOT: Record<Tone, string> = {
  info: 'bg-info-dot',
  success: 'bg-success-dot',
  warn: 'bg-warn-dot',
  danger: 'bg-danger-dot',
  brandtone: 'bg-brandtone-dot',
  accent: 'bg-accent-dot',
  cool: 'bg-cool-dot',
  mint: 'bg-mint-dot',
  neutral: 'bg-neutral-dot',
  orange: 'bg-orange-dot',
  yellow: 'bg-yellow-dot',
  pink: 'bg-pink-dot',
}
export const TEXT: Record<Tone, string> = {
  info: 'text-info-dot',
  success: 'text-success-dot',
  warn: 'text-warn-dot',
  danger: 'text-danger-dot',
  brandtone: 'text-brandtone-dot',
  accent: 'text-accent-dot',
  cool: 'text-cool-dot',
  mint: 'text-mint-dot',
  neutral: 'text-neutral-dot',
  orange: 'text-orange-dot',
  yellow: 'text-yellow-dot',
  pink: 'text-pink-dot',
}
export const DOT_VAR: Record<Tone, string> = {
  info: 'var(--color-info-dot)',
  success: 'var(--color-success-dot)',
  warn: 'var(--color-warn-dot)',
  danger: 'var(--color-danger-dot)',
  brandtone: 'var(--color-brandtone-dot)',
  accent: 'var(--color-accent-dot)',
  cool: 'var(--color-cool-dot)',
  mint: 'var(--color-mint-dot)',
  neutral: 'var(--color-neutral-dot)',
  orange: 'var(--color-orange-dot)',
  yellow: 'var(--color-yellow-dot)',
  pink: 'var(--color-pink-dot)',
}


const VERDICT_TONE: Record<Verdict, Tone> = { GO: 'success', 'CONDITIONAL GO': 'warn', 'NO-GO': 'danger' }
export function verdictTone(verdict: Verdict): Tone {
  return VERDICT_TONE[verdict] ?? 'neutral'
}

const COMPLIANCE_TONE: Record<ComplianceStatus, Tone> = {
  Compliant: 'success',
  'Non-Compliant': 'danger',
  'Needs Verification': 'warn',
}
export function complianceTone(status: ComplianceStatus): Tone {
  return COMPLIANCE_TONE[status] ?? 'neutral'
}

const DOC_TONE: Record<DocStatus, Tone> = {
  Have: 'success',
  Missing: 'danger',
  Expired: 'orange',
  'In Progress': 'info',
  'To Prepare': 'accent',
}
export function docTone(status: DocStatus): Tone {
  return DOC_TONE[status] ?? 'neutral'
}

// Table cell classes shared by every report table.
export const TH =
  'px-3 py-2 text-left text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle whitespace-nowrap'
export const TD = 'px-3 py-2.5 align-top text-sm text-fg-muted'
