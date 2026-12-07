import { demoNow } from './clock'

const DAY_MS = 86_400_000

const ISO = /^\d{4}-\d{2}-\d{2}(T[\d:.+\-Z]*)?$/

/** Only real ISO dates parse; prose like "Within six weeks…" stays prose. */
function parse(iso: string): Date | null {
  if (!iso || !ISO.test(iso.trim())) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d
}

export function isIsoDate(v: string | undefined): boolean {
  return Boolean(v) && ISO.test((v as string).trim())
}

/** "6 Oct 2026" — falls back to the raw string when it is not a date. */
export function fmtDate(iso: string): string {
  const d = parse(iso)
  if (!d) return iso || '—'
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** "6 Oct, 5:00 pm" */
export function fmtDateTime(iso: string): string {
  const d = parse(iso)
  if (!d) return iso || '—'
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function fmtWeekday(iso: string): string {
  const d = parse(iso)
  if (!d) return ''
  return d.toLocaleDateString('en-IN', { weekday: 'short' })
}

/** Whole days from the demo clock (see ./clock) to `iso` (negative when past). */
export function daysUntil(iso: string, now: Date = demoNow()): number | null {
  const d = parse(iso)
  if (!d) return null
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  return Math.round((end - start) / DAY_MS)
}

export function daysLabel(days: number | null): string {
  if (days === null) return 'date not specified'
  if (days < 0) return `${Math.abs(days)}d ago`
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  return `${days} days left`
}

/** Tone for a countdown: calmer the further away, red inside a week. */
export function urgencyTone(days: number | null): 'neutral' | 'info' | 'warn' | 'danger' {
  if (days === null) return 'neutral'
  if (days < 0) return 'neutral'
  if (days <= 5) return 'danger'
  if (days <= 12) return 'warn'
  return 'info'
}

/** "2 h ago" / "12 d ago" relative to the demo clock. */
export function relTime(iso: string, now: Date = demoNow()): string {
  const d = parse(iso)
  if (!d) return ''
  const diff = now.getTime() - d.getTime()
  const m = Math.round(diff / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const dd = Math.round(h / 24)
  return `${dd} d ago`
}

/** ₹34.7 L / ₹1.47 Cr / ₹6,01,210 */
export function fmtInr(n: number | null | undefined, opts: { compact?: boolean } = { compact: true }): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—'
  if (opts.compact) {
    if (n >= 1e7) return `₹${(n / 1e7).toFixed(n >= 1e8 ? 0 : 2).replace(/\.00$/, '')} Cr`
    if (n >= 1e5) return `₹${(n / 1e5).toFixed(n >= 1e6 ? 0 : 1).replace(/\.0$/, '')} L`
  }
  return `₹${n.toLocaleString('en-IN')}`
}

/** Lakhs → compact rupee string (the audited statements are in lakhs). */
export function fmtLakhs(lakhs: number | null | undefined): string {
  if (lakhs === null || lakhs === undefined) return '—'
  return fmtInr(lakhs * 1e5)
}

export function initials(name: string): string {
  return (
    name
      .split(/[\s—–-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('') || '?'
  )
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n))
}

export function pct(n: number): string {
  return `${Math.round(n)}%`
}

/**
 * A tender reference fit to show: the number alone, without the reading note that sometimes follows it
 * ("RFP No. 4048/2-8-1035/2026-27 (cover and NIB). The page footer…"), and '' when the text only says
 * that no number was found. Callers keep the full text for the tooltip.
 */
export function refLabel(ref: string | null | undefined): string {
  const s = (ref ?? '').trim()
  if (!s || /^[-–—]+$/.test(s)) return ''
  if (/^(not\s+(specified|stated|given|found|available|printed|mentioned)|no\s+(tender|reference|ref|nit|rfp|bid)\b|none\b|nil\b|n\/?a\b|unknown\b)/i.test(s)) return ''
  // "RFP No. 4048/…" has a full stop of its own: only cut once the number itself has been seen.
  for (const m of s.matchAll(/\s\(|\.\s|;\s/g)) {
    const head = s.slice(0, m.index)
    if (/\d/.test(head) && head.length >= 8) return head.trim()
  }
  return s
}

/**
 * The short form of a question's explanation. The service writes it as
 * "<requirement> (<page>). What we have: <ours>"; the requirement is already the ask itself, so the
 * short form starts at what we have. Any other wording is returned as it is.
 */
export function weHaveLead(why: string | null | undefined): string {
  const s = (why ?? '').trim()
  const at = s.indexOf('What we have:')
  const lead = at > 0 ? s.slice(at).trim() : s
  // "What we have:" with nothing after it says nothing: keep the full sentence then.
  return lead.length > 'What we have:'.length ? lead : s
}
